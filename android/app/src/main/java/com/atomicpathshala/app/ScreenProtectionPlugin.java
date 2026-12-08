package com.atomicpathshala.app;

import android.app.Activity;
import android.util.Log;
import android.view.Window;
import android.view.WindowManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Controls Android WindowManager.LayoutParams.FLAG_SECURE for the active
 * Capacitor WebView Activity. Driven by the server-authoritative section
 * policy so protection is only active on admin-protected sections.
 */
@CapacitorPlugin(name = "ScreenProtection")
public class ScreenProtectionPlugin extends Plugin {

    private static final String TAG = "ScreenProtectionPlugin";
    private volatile boolean protectionEnabled = false;

    @PluginMethod
    public void setProtected(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        protectionEnabled = enabled;
        applyFlagSecure(enabled, () -> {
            JSObject ret = new JSObject();
            ret.put("enabled", protectionEnabled);
            ret.put("windowSecureFlag", isWindowSecureFlagSet());
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("enabled", protectionEnabled);
            ret.put("windowSecureFlag", false);
            call.resolve(ret);
            return;
        }
        activity.runOnUiThread(() -> {
            JSObject ret = new JSObject();
            ret.put("enabled", protectionEnabled);
            ret.put("windowSecureFlag", isWindowSecureFlagSet());
            call.resolve(ret);
        });
    }

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        applyFlagSecure(protectionEnabled, null);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        applyFlagSecure(protectionEnabled, null);
    }

    @Override
    protected void handleOnRestart() {
        super.handleOnRestart();
        applyFlagSecure(protectionEnabled, null);
    }

    private void applyFlagSecure(final boolean enable, final Runnable onComplete) {
        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            if (onComplete != null) onComplete.run();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                Window window = activity.getWindow();
                if (window != null) {
                    if (enable) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "Failed to update FLAG_SECURE", e);
            } finally {
                if (onComplete != null) {
                    onComplete.run();
                }
            }
        });
    }

    private boolean isWindowSecureFlagSet() {
        Activity activity = getActivity();
        if (activity == null || activity.getWindow() == null) {
            return false;
        }
        int flags = activity.getWindow().getAttributes().flags;
        return (flags & WindowManager.LayoutParams.FLAG_SECURE) != 0;
    }
}
