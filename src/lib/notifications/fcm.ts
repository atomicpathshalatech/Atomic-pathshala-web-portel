import { initializeApp, getApps, cert, type App } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { prisma } from "@/lib/db";
import type { NotificationPayload, PushResult } from "./types";

let firebaseApp: App | null = null;
let isFirebaseConfigured = false;

function getFirebaseAdmin(): App | null {
  if (firebaseApp) return firebaseApp;

  // Also accepted under the service-account JSON's own field names (how they
  // were first added in Vercel: project_id / client_email / private_key).
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.project_id;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL || process.env.client_email;
  let privateKey = process.env.FIREBASE_PRIVATE_KEY || process.env.private_key;

  if (projectId && clientEmail && privateKey) {
    try {
      let key = privateKey.trim();
      if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
        key = key.slice(1, -1).trim();
      }
      key = key.replace(/\\\\n/g, "\n").replace(/\\n/g, "\n").replace(/\r/g, "");

      if (key.includes("-----BEGIN")) {
        const match = key.match(/-----BEGIN[^-]+-----\s*([\s\S]+?)\s*-----END[^-]+-----/);
        if (match && match[1]) {
          key = match[1].replace(/\s+/g, "");
        }
      }

      // Remove any non-base64 preamble before the PKCS#8 "MII" header (e.g. rogue 'n' from truncated '\n')
      const miiIndex = key.indexOf("MII");
      if (miiIndex !== -1) {
        key = key.slice(miiIndex);
      }

      const cleanBase64 = key.replace(/[^A-Za-z0-9+/=]/g, "");
      const lines = cleanBase64.match(/.{1,64}/g) || [cleanBase64];
      const pemKey = `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----\n`;

      const existingApps = getApps();
      if (!existingApps.length) {
        firebaseApp = initializeApp({
          credential: cert({
            projectId,
            clientEmail,
            privateKey: pemKey,
          }),
        });
      } else {
        firebaseApp = existingApps[0]!;
      }
      isFirebaseConfigured = true;
      return firebaseApp;
    } catch (err) {
      console.error("[FCM_INIT_ERROR] Failed to initialize Firebase Admin:", err);
      return null;
    }
  }

  // Graceful fallback for development / unconfigured environments
  return null;
}

/**
 * Send push notification to a list of device tokens via FCM.
 * Automatically chunks into 500-token batches (FCM limit) and cleans up invalid tokens.
 */
export async function sendPushToTokens(
  tokens: string[],
  payload: NotificationPayload,
  options?: {
    tokenUserMap?: Map<string, string>;
    notificationIdMap?: Map<string, string>;
  }
): Promise<PushResult> {
  const result: PushResult = {
    successCount: 0,
    failureCount: 0,
    invalidTokens: [],
  };

  if (!tokens || tokens.length === 0) {
    return result;
  }

  // Determine appropriate Android Notification Channel ID based on event and category
  let channelId = "atomic_pathshala_main";
  const eventType = payload.data?.eventType || "";
  const category = (payload.category as string) || payload.data?.category || "";

  if (
    eventType === "CLASS_REMINDER_15_MIN" ||
    eventType === "CLASS_STARTED" ||
    eventType === "LIVE_CLASS_STARTED"
  ) {
    channelId = "class_reminders";
  } else if (eventType.startsWith("CLASS_")) {
    channelId = "class_updates";
  } else if (eventType.startsWith("TEST_")) {
    channelId = "test_reminders";
  } else if (payload.priority === "urgent" || category === "SYSTEM") {
    channelId = "important_announcements";
  } else if (category === "STUDY_MATERIAL" || category === "MOTIVATION") {
    channelId = "general_updates";
  }

  const isHighPriority =
    payload.priority === "high" ||
    payload.priority === "urgent" ||
    channelId === "class_reminders" ||
    channelId === "class_updates" ||
    channelId === "test_reminders" ||
    channelId === "important_announcements";

  const app = getFirebaseAdmin();

  if (!app || !isFirebaseConfigured) {
    // In production, an unconfigured Firebase Admin means pushes are NOT being
    // delivered. Never count that as success — doing so hides a dead push
    // pipeline behind green metrics. Fail loudly so delivery logs and
    // monitoring reflect reality. Development keeps simulating for local work.
    if (process.env.NODE_ENV === "production") {
      console.error(
        `[FCM_NOT_CONFIGURED] Firebase Admin credentials missing in production — ${tokens.length} push(es) NOT sent. Channel: ${channelId} | Title: "${payload.title}"`
      );
      result.failureCount = tokens.length;
      return result;
    }
    console.info(
      `[FCM Push Simulated - dev] To ${tokens.length} tokens | Channel: ${channelId} | Title: "${payload.title}" | Body: "${payload.body}" | Link: "${payload.deepLink || ""}"`
    );
    result.successCount = tokens.length;
    return result;
  }

  const messaging = getMessaging(app);

  // Chunk tokens into batches of 500
  const CHUNK_SIZE = 500;
  for (let i = 0; i < tokens.length; i += CHUNK_SIZE) {
    const chunk = tokens.slice(i, i + CHUNK_SIZE);

    try {
      const response = await messaging.sendEachForMulticast({
        tokens: chunk,
        notification: {
          title: payload.title,
          body: payload.body,
        },
        data: {
          ...(payload.data || {}),
          title: payload.title,
          body: payload.body,
          deepLink: payload.deepLink || "",
          click_action: payload.deepLink || "",
          channelId,
          metadata: payload.metadata ? JSON.stringify(payload.metadata) : "{}",
        },
        android: {
          priority: isHighPriority ? "high" : "normal",
          notification: {
            channelId,
            icon: "ic_notification",
            color: "#2563EB",
            sound: "default",
            defaultVibrateTimings: true,
            defaultSound: true,
            priority: isHighPriority ? "max" : "high",
            visibility: "public",
            clickAction: payload.deepLink || "",
            imageUrl: payload.image || undefined,
          },
        },
        webpush: {
          notification: {
            icon: payload.icon || "/icons/notification-icon.png",
            badge: "/icons/notification-badge.png",
          },
          fcmOptions: {
            link: payload.deepLink || "/",
          },
        },
      });

      result.successCount += response.successCount;
      result.failureCount += response.failureCount;

      // Check each token response to record audit delivery and de-activate bad tokens
      for (let idx = 0; idx < response.responses.length; idx++) {
        const resp: any = response.responses[idx];
        const badToken = chunk[idx];
        const userId = badToken ? options?.tokenUserMap?.get(badToken) : undefined;
        const notificationId = badToken ? options?.notificationIdMap?.get(badToken) : undefined;

        if (resp.success) {
          if (userId && notificationId) {
            prisma.notificationDelivery
              .create({
                data: {
                  notificationId,
                  userId,
                  channel: "FCM",
                  status: "FCM_ACCEPTED",
                  deliveredAt: new Date(),
                },
              })
              .catch(() => {});
          }
        } else if (resp.error) {
          const code = resp.error.code;
          if (
            code === "messaging/invalid-registration-token" ||
            code === "messaging/registration-token-not-registered"
          ) {
            if (badToken) {
              result.invalidTokens.push(badToken);
            }
          }

          if (userId && notificationId) {
            prisma.notificationDelivery
              .create({
                data: {
                  notificationId,
                  userId,
                  channel: "FCM",
                  status: "FAILED",
                  errorMessage: resp.error.message || code || "FCM Delivery Failed",
                },
              })
              .catch(() => {});
          }
        }
      }
    } catch (chunkError) {
      console.error("[FCM_MULTICAST_ERROR]", chunkError);
      result.failureCount += chunk.length;
    }
  }

  // Auto-deactivate invalid tokens from database
  if (result.invalidTokens.length > 0) {
    try {
      await prisma.userDevice.updateMany({
        where: { fcmToken: { in: result.invalidTokens } },
        data: { isActive: false },
      });
      console.info(
        `[FCM] Deactivated ${result.invalidTokens.length} expired/invalid device tokens.`
      );
    } catch (dbErr) {
      console.error("[FCM_CLEANUP_DB_ERROR]", dbErr);
    }
  }

  return result;
}
