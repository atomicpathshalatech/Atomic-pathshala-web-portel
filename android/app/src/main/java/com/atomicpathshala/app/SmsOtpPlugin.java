package com.atomicpathshala.app;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Bundle;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.phone.SmsRetriever;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Status;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Automatic OTP read via Google Play Services' SMS User Consent API.
 *
 * WHY USER CONSENT (not SMS Retriever): the OTP text comes from a fixed,
 * DLT-approved MSG91 template, so we can't embed the 11-char app hash that
 * SMS Retriever needs. User Consent needs no hash and no SMS format change —
 * and crucially NO SMS permission (no READ_SMS / RECEIVE_SMS). The user taps
 * a single system consent dialog once; the OS then hands us only that one
 * message. Manual OTP entry is never blocked — this is pure assistance.
 *
 * One-shot, promise-style: startListening() resolves with the detected code
 * (or an empty code on timeout / denial / cancel), so the web layer can
 * autofill and auto-submit. The listener auto-stops on first message, on the
 * 5-minute GMS timeout, or when stopListening() is called (verify / resend /
 * leaving the screen).
 */
@CapacitorPlugin(name = "SmsOtp")
public class SmsOtpPlugin extends Plugin {

    private static final String TAG = "SmsOtpPlugin";
    private static final Pattern SIX_DIGITS = Pattern.compile("\\b(\\d{6})\\b");
    private static final Pattern ANY_CODE = Pattern.compile("(\\d{4,8})");

    private BroadcastReceiver receiver;
    private PluginCall pendingCall;

    @PluginMethod
    public void isSupported(PluginCall call) {
        JSObject ret = new JSObject();
        // Available on any device with Google Play services; the web layer
        // treats a failure/absence as "manual entry only".
        ret.put("supported", true);
        call.resolve(ret);
    }

    /**
     * Begin listening for the next incoming OTP SMS. The call is kept alive
     * and resolved later: with {code} on success, or {code:""} on timeout /
     * denial / cancel.
     */
    @PluginMethod
    public void startListening(final PluginCall call) {
        cancelPending("RESTARTED"); // a new request supersedes any previous one
        unregisterReceiver();

        pendingCall = call;
        call.setKeepAlive(true);

        registerReceiver();

        SmsRetriever.getClient(getContext())
            .startSmsUserConsent(null) // null = any sender (MSG91 uses an alphanumeric sender ID)
            .addOnFailureListener(e -> {
                Log.w(TAG, "startSmsUserConsent failed", e);
                finishWithEmpty("START_FAILED");
            });
    }

    /** Stop listening and resolve any in-flight request as cancelled. */
    @PluginMethod
    public void stopListening(PluginCall call) {
        cancelPending("STOPPED");
        unregisterReceiver();
        call.resolve();
    }

    private void registerReceiver() {
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!SmsRetriever.SMS_RETRIEVED_ACTION.equals(intent.getAction())) return;
                Bundle extras = intent.getExtras();
                if (extras == null) return;
                Status status = (Status) extras.get(SmsRetriever.EXTRA_STATUS);
                if (status == null) return;

                unregisterReceiver(); // one-shot

                if (status.getStatusCode() == CommonStatusCodes.SUCCESS) {
                    Intent consentIntent = extras.getParcelable(SmsRetriever.EXTRA_CONSENT_INTENT);
                    if (consentIntent == null || pendingCall == null) {
                        finishWithEmpty("NO_CONSENT_INTENT");
                        return;
                    }
                    try {
                        // Routes the result back to onConsentResult with this call.
                        startActivityForResult(pendingCall, consentIntent, "onConsentResult");
                    } catch (Exception e) {
                        Log.w(TAG, "Could not launch consent dialog", e);
                        finishWithEmpty("CONSENT_LAUNCH_FAILED");
                    }
                } else {
                    finishWithEmpty("TIMEOUT"); // no matching SMS within 5 minutes
                }
            }
        };

        IntentFilter filter = new IntentFilter(SmsRetriever.SMS_RETRIEVED_ACTION);
        // The broadcast comes from Google Play services (an external app) but
        // is protected by its signature-level SEND permission, so we register
        // exported + permission-guarded. ContextCompat supplies the API 33+
        // RECEIVER_EXPORTED flag.
        ContextCompat.registerReceiver(
            getContext(),
            receiver,
            filter,
            SmsRetriever.SEND_PERMISSION,
            null,
            ContextCompat.RECEIVER_EXPORTED
        );
    }

    @ActivityCallback
    private void onConsentResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String code = "";
        String message = "";
        boolean cancelled = false;
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            message = result.getData().getStringExtra(SmsRetriever.EXTRA_SMS_MESSAGE);
            code = extractOtp(message);
        } else {
            cancelled = true; // user denied / dismissed the consent dialog
        }
        JSObject ret = new JSObject();
        ret.put("code", code == null ? "" : code);
        ret.put("message", message == null ? "" : message);
        ret.put("cancelled", cancelled);
        call.setKeepAlive(false);
        call.resolve(ret);
        if (call == pendingCall) pendingCall = null;
    }

    /** Resolve the in-flight start call with an empty code (no autofill). */
    private void finishWithEmpty(String reason) {
        PluginCall call = pendingCall;
        pendingCall = null;
        if (call == null) return;
        JSObject ret = new JSObject();
        ret.put("code", "");
        ret.put("reason", reason);
        call.setKeepAlive(false);
        call.resolve(ret);
    }

    private void cancelPending(String reason) {
        if (pendingCall != null) finishWithEmpty(reason);
    }

    /** First 6-digit group if present, else any 4–8 digit run. */
    private String extractOtp(String message) {
        if (message == null) return "";
        Matcher six = SIX_DIGITS.matcher(message);
        if (six.find()) return six.group(1);
        Matcher any = ANY_CODE.matcher(message);
        if (any.find()) return any.group(1);
        return "";
    }

    private void unregisterReceiver() {
        if (receiver != null) {
            try { getContext().unregisterReceiver(receiver); } catch (Exception ignored) {}
            receiver = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        cancelPending("DESTROYED");
        unregisterReceiver();
        super.handleOnDestroy();
    }
}
