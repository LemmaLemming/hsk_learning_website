package app.hskflashcards.mobile;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (bridge == null) return;
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = bridge.getWebView();
                // Use a child of window as the target. This guarantees window's
                // capture listener (overlays) runs before its bubble listener
                // (navigation), even on WebViews that order target listeners by age.
                webView.evaluateJavascript("""
                    (() => {
                      const event = new CustomEvent("hsk:back", {
                        bubbles: true, cancelable: true, detail: {background: false}
                      });
                      document.dispatchEvent(event);
                      return event.detail.background ? 2 : event.defaultPrevented ? 1 : 0;
                    })()
                    """, result -> {
                    if (isFinishing() || isDestroyed() || "1".equals(result)) return;
                    if ("2".equals(result) || !webView.canGoBack()) moveTaskToBack(true);
                    else webView.goBack();
                });
            }
        });
    }
}
