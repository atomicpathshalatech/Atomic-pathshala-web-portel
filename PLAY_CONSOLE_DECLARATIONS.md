# Play Console Declaration Pack — Floating Poll Overlay

> Decision: **keep** the floating-poll overlay and declare it. This file is the paste-ready content for the Play Console forms + review justification. Nothing here is code — it's what you submit alongside the AAB.

The overlay uses **two** things Google scrutinizes:
1. `SYSTEM_ALERT_WINDOW` ("Display over other apps")
2. `FOREGROUND_SERVICE_SPECIAL_USE` (on `FloatingPollService`)

Target API is **35 (Android 15)**, so the foreground-service declaration is **mandatory** and usually wants a **demo video**.

---

## A. Foreground Service — `specialUse` declaration
**Where:** Play Console → **App content** → **Foreground service permissions** → declare `FOREGROUND_SERVICE_SPECIAL_USE`.

> Your app already carries two FGS. Declare **both**, but only `FloatingPollService` is `specialUse` now (the live-streaming service was moved to `microphone|camera` and needs its own mic/camera FGS entry, not a specialUse justification).

**Service:** `FloatingPollService`

**Field — "What is your app's use case for this foreground service?"**
> During a live class, the teacher can launch an interactive poll/quiz. Students often watch the live stream in the YouTube app or minimise our app. This foreground service shows a small floating card with the current poll question and answer options over whatever the student is viewing, keeps it in sync with the server (poll opened / closed / results revealed), and submits the student's answer. It runs in the foreground so the poll appears and updates in real time while our app is in the background; a normal background service would be deferred or killed by the OS and the student would miss the poll.

**Field — "Why is another foreground service type not appropriate?"**
> The service does not record audio or video, use the camera or microphone, access location, play media, make a phone call, or connect to an external device, so none of the typed foreground-service categories (microphone, camera, location, mediaPlayback, phoneCall, connectedDevice, mediaProjection, health, remoteMessaging) apply. Its work is a lightweight periodic sync with our own backend plus a UI overlay. `shortService` is unsuitable because a class runs far longer than its time limit, and `dataSync` is restricted on Android 15 and is intended for user-initiated bulk transfers. `specialUse` is therefore the only honest fit.

**Demo video (Google usually requires one for `specialUse`):** record a ~30–60s screen capture showing:
1. A student in a live class; they press Home / open the YouTube app.
2. The teacher starts a poll → the floating card appears over the other app.
3. The student taps an answer → it confirms.
4. Results reveal in the card; it dismisses when the poll closes.
Upload unlisted to YouTube and paste the link in the declaration.

**Manifest already supports this** (`android/app/src/main/AndroidManifest.xml`):
```xml
<service
    android:name=".FloatingPollService"
    android:foregroundServiceType="specialUse">
  <property
    android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
    android:value="Live class interactive floating poll overlay over external YouTube video" />
</service>
```

**Also declare (standard, no justification needed):** `FloatingPollService`? No — the other FGS is `LiveClassStreamingService` with type **microphone** + **camera**. In the same form, declare those two types with: *"Keeps the teacher's live audio/video class streaming when the app is minimised during teaching."*

---

## B. `SYSTEM_ALERT_WINDOW` ("Display over other apps")
There is **no dedicated Console form** for this permission, but reviewers flag it and can reject misuse. Keep this justification on hand (store-listing notes / reply to a review query):

**Justification:**
> `SYSTEM_ALERT_WINDOW` is used solely to show the live-class poll card over other apps while a class is in progress, so students who watch the stream in the YouTube app can still answer the teacher's polls. It is never used for ads, to obscure system UI, or outside a live class. The overlay is dismissible, appears only when a poll is active, and the service stops when the class ends.

**Compliance checklist (all already true in code — keep it that way):**
- ✅ Prominent disclosure **before** requesting: `MainActivity` shows an explain-dialog, and `FloatingPollPermissionPrompt.tsx` explains the "over other apps" purpose before sending the user to settings.
- ✅ Graceful degradation: if the permission is denied, `FloatingPollService` checks `Settings.canDrawOverlays` and no-ops — the app still works; polls just show in-app only.
- ✅ Scoped lifetime: overlay only during an active poll; service stops at class end.
- ⚠️ Do **not** request the permission at first launch for all users. Request it in-context the first time a student enters a live class, so the purpose is obvious to both the student and a reviewer.

---

## C. Data safety entry for the poll sync
`FloatingPollService` sends the student's **session cookie** and **selected option** to your **own** backend (`/api/whiteboard/sessions/.../quiz...`). Declare under Data safety:
- **App activity → "In-app actions"** (the poll answer): collected, not shared, for app functionality.
- It is **first-party only** — not shared with any third party. Say so.

---

## D. Residual risk (be honest with yourself)
`specialUse` is the category Google reviews most strictly. If they reject it, the fallback is the "Remove overlay" path: polls still work **inside** the app (WebView), you just lose polls-while-backgrounded. Keep that change ready as plan B so a rejection doesn't block the whole release.
