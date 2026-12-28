package net.hanar.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;

import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends BridgeActivity {
    public static final String CHANNEL_ID = "hanar_high_importance_channel";
    private static final String CHANNEL_NAME = "Hanar (high importance)";
    private static final String CHANNEL_DESCRIPTION = "Direct messages and Hanar alerts";
    private static final String TAG = "HanarCap";

    private static final String PREFS_NAME = "hanar_native_auth";
    private static final String KEY_ACCESS_TOKEN = "hanar_access_token";
    private static final String KEY_REFRESH_TOKEN = "hanar_refresh_token";
    private static final String KEY_EXPIRES_IN = "hanar_expires_in";
    private static final String KEY_PENDING_FCM_TOKEN = "hanar_pending_fcm_register_token";
    private static final String HANAR_API_ORIGIN = "https://www.hanar.net";
    private static final int REQ_POST_NOTIFICATIONS = 1001;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile String currentFcmToken = null;
    private volatile String lastPostedFcmToken = null;
    private boolean bridgesAttached = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        setTheme(R.style.AppTheme_NoActionBar);
        supportRequestWindowFeature(Window.FEATURE_NO_TITLE);
        EdgeToEdge.enable(
            this,
            SystemBarStyle.light(Color.WHITE, Color.WHITE),
            SystemBarStyle.light(Color.WHITE, Color.WHITE)
        );
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.WHITE);
        getWindow().setNavigationBarColor(Color.WHITE);

        ensureHanarHighImportanceChannel(this);
        GeolocationPermissions.getInstance().allow("https://www.hanar.net");
        GeolocationPermissions.getInstance().allow("https://hanar.net");

        super.onCreate(savedInstanceState);

        if (getSupportActionBar() != null) {
            getSupportActionBar().hide();
        }
        WindowInsetsControllerCompat insetsController =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(true);
            insetsController.setAppearanceLightNavigationBars(true);
        }
        applySystemBarInsets();
        requestNotificationPermissionIfNeeded();
        attachWebViewBridges();
        fetchFcmTokenAndSync();
        handleIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        applySystemBarInsets();
        attachWebViewBridges();
        flushPendingFcmRegistration();
        deliverFcmTokenToWebView();
        syncUnreadCountsToWebView();
    }

    @Override
    public void onDestroy() {
        executor.shutdownNow();
        super.onDestroy();
    }

    private void applySystemBarInsets() {
        View decorView = getWindow().getDecorView();
        if (decorView != null) {
            decorView.setBackgroundColor(Color.WHITE);
        }
        View target = findViewById(android.R.id.content);
        if (getBridge() != null && getBridge().getWebView() != null) {
            Object parent = getBridge().getWebView().getParent();
            if (parent instanceof View) {
                target = (View) parent;
            }
        }
        if (target == null) return;
        target.setBackgroundColor(Color.WHITE);
        ViewCompat.setOnApplyWindowInsetsListener(target, (view, windowInsets) -> {
            Insets systemBars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets navBars = windowInsets.getInsetsIgnoringVisibility(
                WindowInsetsCompat.Type.navigationBars()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            int bottomInset = Math.max(Math.max(systemBars.bottom, navBars.bottom), ime.bottom);
            view.setPadding(systemBars.left, systemBars.top, systemBars.right, bottomInset);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(target);
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                    this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_POST_NOTIFICATIONS
                );
            }
        }
    }

    private void attachWebViewBridges() {
        if (bridgesAttached || getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        bridgesAttached = true;

        webView.addJavascriptInterface(new HanarShareBridge(), "HanarAppShare");
        webView.addJavascriptInterface(new HanarOpenMapsBridge(), "HanarAppOpenMaps");
        webView.addJavascriptInterface(new HanarOpenUrlBridge(), "HanarAppOpenUrl");
        webView.addJavascriptInterface(new HanarNavigateBridge(), "HanarAppNavigate");
        webView.addJavascriptInterface(new HanarLogoutBridge(), "HanarAppLogout");

        webView.setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (handleHanarAuthUri(uri)) {
                    return true;
                }
                if ("hanar".equalsIgnoreCase(uri.getScheme())) {
                    return true;
                }
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                if (!"http".equals(scheme) && !"https".equals(scheme)) {
                    openExternal(uri);
                    return true;
                }
                String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
                if (!"hanar.net".equals(host) && !"www.hanar.net".equals(host)) {
                    openExternal(uri);
                    return true;
                }
                return super.shouldOverrideUrlLoading(view, request);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                injectCompatibilityHelpers(view);
                deliverFcmTokenToWebView();
                syncUnreadCountsToWebView();
            }
        });
    }

    private void injectCompatibilityHelpers(WebView view) {
        String js = "(function(){"
            + "function sendShare(d){try{var o=d||{};var p=JSON.stringify({"
            + "title:o.title!=null?String(o.title):'',"
            + "text:o.text!=null?String(o.text):'',"
            + "url:o.url!=null?String(o.url):''});"
            + "if(window.HanarAppShare&&typeof window.HanarAppShare.postMessage==='function'){window.HanarAppShare.postMessage(p);}"
            + "}catch(e){}}"
            + "if(!navigator.share){navigator.share=function(d){sendShare(d);return Promise.resolve();};}"
            + "if(window.HanarApp){"
            + "window.HanarApp.share=function(d){sendShare(d);return Promise.resolve();};"
            + "window.HanarApp.openMaps=function(a){if(a&&window.HanarAppOpenMaps){window.HanarAppOpenMaps.postMessage(String(a));}};"
            + "}"
            + "})();";
        view.evaluateJavascript(js, null);
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data != null && handleHanarAuthUri(data)) {
            return;
        }
        Bundle extras = intent.getExtras();
        if (extras != null) {
            String targetUrl = resolveUrlFromNotificationExtras(extras);
            if (targetUrl != null && !targetUrl.isEmpty()) {
                navigateInWebView(appendFromApp(targetUrl));
            }
        }
    }

    private boolean handleHanarAuthUri(Uri uri) {
        if (uri == null || !"hanar".equalsIgnoreCase(uri.getScheme()) || !"auth".equalsIgnoreCase(uri.getHost())) {
            return false;
        }
        String accessToken = uri.getQueryParameter("access_token");
        if (accessToken == null || accessToken.isEmpty()) {
            return true;
        }
        String refreshToken = uri.getQueryParameter("refresh_token");
        String expiresIn = uri.getQueryParameter("expires_in");

        SharedPreferences.Editor editor = getPrefs().edit().putString(KEY_ACCESS_TOKEN, accessToken);
        if (refreshToken != null && !refreshToken.isEmpty()) {
            editor.putString(KEY_REFRESH_TOKEN, refreshToken);
        }
        if (expiresIn != null && !expiresIn.isEmpty()) {
            editor.putString(KEY_EXPIRES_IN, expiresIn);
        }
        editor.apply();

        lastPostedFcmToken = null;
        flushPendingFcmRegistration();
        deliverFcmTokenToWebView();
        syncUnreadCountsToWebView();
        return true;
    }

    private void fetchFcmTokenAndSync() {
        try {
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (!task.isSuccessful() || task.getResult() == null) {
                    Log.w(TAG, "FCM getToken failed", task.getException());
                    return;
                }
                String token = task.getResult();
                if (token != null && !token.isEmpty()) {
                    currentFcmToken = token;
                    registerFcmTokenWithBackend(token);
                    deliverFcmTokenToWebView();
                }
            });
        } catch (Exception e) {
            Log.w(TAG, "FirebaseMessaging unavailable", e);
        }
    }

    private void flushPendingFcmRegistration() {
        String bearer = getPrefs().getString(KEY_ACCESS_TOKEN, null);
        if (bearer == null || bearer.isEmpty()) return;
        String token = currentFcmToken != null ? currentFcmToken : getPrefs().getString(KEY_PENDING_FCM_TOKEN, null);
        if (token != null && !token.isEmpty()) {
            registerFcmTokenWithBackend(token);
        }
    }

    private void registerFcmTokenWithBackend(String fcmToken) {
        if (fcmToken == null || fcmToken.isEmpty()) return;
        String bearer = getPrefs().getString(KEY_ACCESS_TOKEN, null);
        if (bearer == null || bearer.isEmpty()) {
            getPrefs().edit().putString(KEY_PENDING_FCM_TOKEN, fcmToken).apply();
            return;
        }
        if (fcmToken.equals(lastPostedFcmToken)) return;

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(HANAR_API_ORIGIN + "/api/push/register-token");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(10000);
                conn.setRequestProperty("Authorization", "Bearer " + bearer);
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");

                JSONObject payload = new JSONObject();
                payload.put("token", fcmToken);
                payload.put("platform", "android");
                byte[] body = payload.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body);
                }

                int code = conn.getResponseCode();
                if (code == 200) {
                    lastPostedFcmToken = fcmToken;
                    getPrefs().edit().remove(KEY_PENDING_FCM_TOKEN).apply();
                } else {
                    Log.w(TAG, "register-token HTTP " + code);
                }
            } catch (Exception e) {
                Log.w(TAG, "register-token error", e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private void deliverFcmTokenToWebView() {
        String token = currentFcmToken;
        if (token == null || token.isEmpty() || getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;

        String escaped = JSONObject.quote(token);
        String js = "(function(){if(window.HanarApp&&typeof window.HanarApp.onToken==='function'){window.HanarApp.onToken("
            + escaped + ",\"android\");}})();";
        runOnUiThread(() -> webView.evaluateJavascript(js, null));
    }

    private void syncUnreadCountsToWebView() {
        String bearer = getPrefs().getString(KEY_ACCESS_TOKEN, null);
        if (bearer == null || bearer.isEmpty() || getBridge() == null) return;

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(HANAR_API_ORIGIN + "/api/app/unread-counts");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(10000);
                conn.setRequestProperty("Authorization", "Bearer " + bearer);
                conn.setRequestProperty("Accept", "application/json");
                if (conn.getResponseCode() != 200) return;

                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                }
                JSONObject json = new JSONObject(sb.toString());
                if (!json.has("bellNotificationsUnread") || !json.has("directMessagesUnread")) return;
                JSONObject detail = new JSONObject();
                detail.put("bellNotificationsUnread", json.getInt("bellNotificationsUnread"));
                detail.put("directMessagesUnread", json.getInt("directMessagesUnread"));

                String js = "(function(){try{"
                    + "window.dispatchEvent(new CustomEvent('hanar:unread-counts',{detail:" + detail.toString() + "}));"
                    + "window.dispatchEvent(new CustomEvent('notifications:updated'));"
                    + "}catch(e){}})();";
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null) {
                    runOnUiThread(() -> webView.evaluateJavascript(js, null));
                }
            } catch (Exception e) {
                Log.w(TAG, "unread-counts error", e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private String resolveUrlFromNotificationExtras(Bundle extras) {
        String url = getNonEmptyExtra(extras, "url");
        if (url != null) return url;
        String link = getNonEmptyExtra(extras, "link");
        if (link != null) return link;
        String path = getNonEmptyExtra(extras, "path");
        if (path != null) {
            if (path.startsWith("http://") || path.startsWith("https://")) return path;
            String seg = path.startsWith("/") ? path : "/" + path;
            return HANAR_API_ORIGIN + seg;
        }
        String type = getNonEmptyExtra(extras, "type");
        if (type == null) return null;
        type = type.toLowerCase();
        String slug = getNonEmptyExtra(extras, "slug");
        if ("business".equals(type) && slug != null) {
            return HANAR_API_ORIGIN + "/business/" + slug + "?platform=app";
        }
        if (("organization".equals(type) || "org".equals(type)) && slug != null) {
            return HANAR_API_ORIGIN + "/organization/" + slug + "?platform=app";
        }
        if ("blast".equals(type) || "promo".equals(type) || "promotion".equals(type)) {
            String bid = getNonEmptyExtra(extras, "blast_id");
            if (bid == null) bid = getNonEmptyExtra(extras, "id");
            if (bid != null) {
                return HANAR_API_ORIGIN + "/?platform=app&blast=" + Uri.encode(bid);
            }
        }
        if ("direct_message".equals(type) || "message".equals(type) || "dm".equals(type)
            || "chat".equals(type) || "conversation".equals(type)
            || "new_message".equals(type) || "new_dm".equals(type) || "inbox_message".equals(type)) {
            String cid = firstNonEmpty(extras, "conversation_id", "conversationId", "thread_id", "chat_id", "room_id", "sender_id", "senderId", "id");
            if (cid != null) {
                return HANAR_API_ORIGIN + "/messages?platform=app&conversation_id=" + Uri.encode(cid);
            }
            return HANAR_API_ORIGIN + "/messages?platform=app";
        }
        return null;
    }

    private String firstNonEmpty(Bundle extras, String... keys) {
        for (String key : keys) {
            String val = getNonEmptyExtra(extras, key);
            if (val != null) return val;
        }
        return null;
    }

    private String getNonEmptyExtra(Bundle extras, String key) {
        Object v = extras.get(key);
        if (v == null) return null;
        String s = v.toString().trim();
        return s.isEmpty() ? null : s;
    }

    private String appendFromApp(String rawUrl) {
        Uri uri = Uri.parse(rawUrl);
        if (uri.getQueryParameter("from") != null) return rawUrl;
        return uri.buildUpon().appendQueryParameter("from", "app").build().toString();
    }

    private void navigateInWebView(String url) {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView != null) {
            runOnUiThread(() -> webView.loadUrl(url));
        }
    }

    private void openExternal(Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            Log.w(TAG, "Unable to open external URI: " + uri, e);
        }
    }

    private SharedPreferences getPrefs() {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private class HanarShareBridge {
        @JavascriptInterface
        public void postMessage(String raw) {
            if (raw == null || raw.trim().isEmpty()) return;
            String title = "";
            String text = "";
            String url = "";
            try {
                JSONObject json = new JSONObject(raw);
                title = json.optString("title", "");
                text = json.optString("text", "");
                url = json.optString("url", "");
            } catch (Exception ignored) {
                text = raw.trim();
            }
            StringBuilder sb = new StringBuilder();
            if (!title.isEmpty()) sb.append(title);
            if (!text.isEmpty()) {
                if (sb.length() > 0) sb.append("\n\n");
                sb.append(text);
            }
            if (!url.isEmpty()) {
                if (sb.length() > 0) sb.append("\n\n");
                sb.append(url);
            }
            String shareBody = sb.toString().trim();
            if (shareBody.isEmpty()) return;
            final String subject = title;
            runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, shareBody);
                if (!subject.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, subject);
                startActivity(Intent.createChooser(send, "Share"));
            });
        }
    }

    private class HanarOpenMapsBridge {
        @JavascriptInterface
        public void postMessage(String address) {
            if (address == null || address.trim().isEmpty()) return;
            Uri geo = Uri.parse("geo:0,0?q=" + Uri.encode(address.trim()));
            runOnUiThread(() -> openExternal(geo));
        }
    }

    private class HanarOpenUrlBridge {
        @JavascriptInterface
        public void postMessage(String rawUrl) {
            if (rawUrl == null || rawUrl.trim().isEmpty()) return;
            Uri uri = Uri.parse(rawUrl.trim());
            runOnUiThread(() -> openExternal(uri));
        }
    }

    private class HanarNavigateBridge {
        @JavascriptInterface
        public void postMessage(String rawUrl) {
            if (rawUrl == null || rawUrl.trim().isEmpty()) return;
            navigateInWebView(appendFromApp(rawUrl.trim()));
        }
    }

    private class HanarLogoutBridge {
        @JavascriptInterface
        public void postMessage(String raw) {
            SharedPreferences prefs = getPrefs();
            String bearer = prefs.getString(KEY_ACCESS_TOKEN, null);
            String token = currentFcmToken != null ? currentFcmToken : prefs.getString(KEY_PENDING_FCM_TOKEN, null);

            prefs.edit()
                .remove(KEY_ACCESS_TOKEN)
                .remove(KEY_REFRESH_TOKEN)
                .remove(KEY_EXPIRES_IN)
                .remove(KEY_PENDING_FCM_TOKEN)
                .apply();
            lastPostedFcmToken = null;

            if (bearer == null || bearer.isEmpty() || token == null || token.isEmpty()) {
                return;
            }

            executor.execute(() -> {
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(HANAR_API_ORIGIN + "/api/push/unregister-token");
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(10000);
                    conn.setRequestProperty("Authorization", "Bearer " + bearer);
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");

                    JSONObject payload = new JSONObject();
                    payload.put("token", token);
                    byte[] body = payload.toString().getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(body);
                    }

                    int code = conn.getResponseCode();
                    if (code != 200) {
                        Log.w(TAG, "unregister-token HTTP " + code);
                    }
                } catch (Exception e) {
                    Log.w(TAG, "unregister-token error", e);
                } finally {
                    if (conn != null) conn.disconnect();
                }
            });
        }
    }

    public static void ensureHanarHighImportanceChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
        if (existing != null && existing.getImportance() >= NotificationManager.IMPORTANCE_HIGH) {
            return;
        }
        if (existing != null) {
            nm.deleteNotificationChannel(CHANNEL_ID);
        }
        Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription(CHANNEL_DESCRIPTION);
        channel.enableVibration(true);
        channel.setShowBadge(true);
        channel.enableLights(true);
        channel.setSound(soundUri, attrs);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(channel);
    }
}
