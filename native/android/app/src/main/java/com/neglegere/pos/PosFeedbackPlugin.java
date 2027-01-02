package com.neglegere.pos;

import android.os.Build;
import android.view.HapticFeedbackConstants;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PosFeedback")
public class PosFeedbackPlugin extends Plugin {
    @PluginMethod
    public void acknowledge(PluginCall call) {
        final String kind = call.getString("kind", "");
        final int effect;
        switch (kind) {
            case "scan": effect = HapticFeedbackConstants.CLOCK_TICK; break;
            case "menu": effect = HapticFeedbackConstants.LONG_PRESS; break;
            case "checkout": effect = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.CLOCK_TICK; break;
            case "error": effect = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.CLOCK_TICK; break;
            default: call.resolve(); return;
        }
        getActivity().runOnUiThread(() -> {
            // The View API honors the user's system and view settings. Do not
            // use raw Vibrator or flags overriding haptic-feedback preferences.
            if (getActivity().hasWindowFocus() && getBridge().getWebView() != null)
                getBridge().getWebView().performHapticFeedback(effect);
            call.resolve();
        });
    }
}
