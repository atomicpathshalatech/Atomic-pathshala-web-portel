package com.atomicpathshala.app;

import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import androidx.annotation.NonNull;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public class AtomicFirebaseMessagingService extends MessagingService {

    private static final String TAG = "AtomicFloatingPoll";

    @Override
    public void onCreate() {
        super.onCreate();
        AtomicNotificationChannels.createAllChannels(this);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);

        try {
            Map<String, String> data = remoteMessage.getData();
            Log.d(TAG, "[FCM] Background push notification received: " + data);

            String eventType = data.get("eventType");
            String classId = data.get("classId");
            if (classId == null || classId.isEmpty()) {
                classId = data.get("entityId");
            }
            String deepLink = data.get("deepLink");
            if ((classId == null || classId.isEmpty()) && deepLink != null && deepLink.contains("/live-class/")) {
                classId = deepLink.substring(deepLink.lastIndexOf("/") + 1);
            }

            // Do not start a specialUse ForegroundService from background FCM on Android 12+;
            // it throws ForegroundServiceStartNotAllowedException and violates Play FGS policy.
            // The push notification itself opens the live class when tapped.
            if ("LIVE_CLASS_STARTED".equals(eventType) || (classId != null && !classId.isEmpty())) {
                Log.d(TAG, "[FCM] Live Class push received for class: " + classId);
            }
        } catch (Exception e) {
            Log.e(TAG, "[FCM] Error in background push processing: " + e.getMessage(), e);
        }
    }
}
