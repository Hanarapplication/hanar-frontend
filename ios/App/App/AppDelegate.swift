import UIKit
import Capacitor
import UserNotifications
import WebKit
#if canImport(FirebaseCore)
import FirebaseCore
#endif
#if canImport(FirebaseMessaging)
import FirebaseMessaging
#endif

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate, WKScriptMessageHandler {

    var window: UIWindow?

    private let hanarAPIOrigin = "https://www.hanar.net"
    private let keyAccessToken = "hanar_access_token"
    private let keyRefreshToken = "hanar_refresh_token"
    private let keyExpiresIn = "hanar_expires_in"
    private let keyPendingFCMToken = "hanar_pending_fcm_register_token"

    private var currentFCMToken: String?
    private var lastPostedFCMToken: String?
    private var bridgesAttached = false

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        configureFirebaseIfAvailable()

        UNUserNotificationCenter.current().delegate = self
        requestNotificationPermissionAndRegister(application)

        DispatchQueue.main.async { [weak self] in
            self?.attachWebViewBridges()
        }

        if let remoteNotification = launchOptions?[.remoteNotification] as? [AnyHashable: Any],
           let targetURL = resolveURL(from: remoteNotification) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
                self?.navigateInWebView(self?.appendFromApp(targetURL) ?? targetURL)
            }
        }

        return true
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        attachWebViewBridges()
        flushPendingFCMRegistration()
        deliverFCMTokenToWebView()
        syncUnreadCountsToWebView()
    }

    // MARK: - URL / Deep Links

    func application(
        _ app: UIApplication,
        open url: URL,
        options: [UIApplication.OpenURLOptionsKey: Any] = [:]
    ) -> Bool {
        if handleHanarAuthURL(url) {
            return true
        }
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(
        _ application: UIApplication,
        continue userActivity: NSUserActivity,
        restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
    ) -> Bool {
        if let url = userActivity.webpageURL, handleHanarAuthURL(url) {
            return true
        }
        return ApplicationDelegateProxy.shared.application(
            application,
            continue: userActivity,
            restorationHandler: restorationHandler
        )
    }

    // MARK: - APNs / Push Notifications

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
        #if canImport(FirebaseMessaging)
        if Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil {
            Messaging.messaging().apnsToken = deviceToken
            fetchFCMTokenAndSync()
        }
        #endif
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        print("[HanarPush] didFailToRegisterForRemoteNotificationsWithError: \(error.localizedDescription)")
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .badge, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let userInfo = response.notification.request.content.userInfo
        if let targetURL = resolveURL(from: userInfo) {
            navigateInWebView(appendFromApp(targetURL))
        }
        completionHandler()
    }

    // MARK: - Firebase

    private func configureFirebaseIfAvailable() {
        #if canImport(FirebaseCore)
        guard Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil else {
            return
        }
        if FirebaseApp.app() == nil {
            FirebaseApp.configure()
        }
        #if canImport(FirebaseMessaging)
        Messaging.messaging().delegate = self
        fetchFCMTokenAndSync()
        #endif
        #endif
    }

    private func requestNotificationPermissionAndRegister(_ application: UIApplication) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound]) { granted, error in
            if let error = error {
                print("[HanarPush] requestAuthorization error: \(error.localizedDescription)")
            }
            guard granted else {
                print("[HanarPush] notification permission not granted")
                return
            }
            DispatchQueue.main.async {
                application.registerForRemoteNotifications()
            }
        }
    }

    private func fetchFCMTokenAndSync() {
        #if canImport(FirebaseMessaging)
        guard Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil else {
            print("[HanarPush] GoogleService-Info.plist missing from app bundle")
            return
        }
        Messaging.messaging().token { [weak self] token, error in
            if let error = error {
                print("[HanarPush] FCM token fetch failed: \(error.localizedDescription)")
                return
            }
            guard let self = self, let token = token, !token.isEmpty else {
                return
            }
            self.currentFCMToken = token
            self.registerFCMTokenWithBackend(token)
            self.deliverFCMTokenToWebView()
        }
        #endif
    }

    private func flushPendingFCMRegistration() {
        guard let bearer = UserDefaults.standard.string(forKey: keyAccessToken), !bearer.isEmpty else {
            return
        }
        let token = currentFCMToken ?? UserDefaults.standard.string(forKey: keyPendingFCMToken)
        if let token = token, !token.isEmpty {
            registerFCMTokenWithBackend(token)
        }
    }

    private func registerFCMTokenWithBackend(_ fcmToken: String) {
        guard !fcmToken.isEmpty else { return }
        guard let bearer = UserDefaults.standard.string(forKey: keyAccessToken), !bearer.isEmpty else {
            UserDefaults.standard.set(fcmToken, forKey: keyPendingFCMToken)
            return
        }
        if fcmToken == lastPostedFCMToken { return }

        guard let url = URL(string: "\(hanarAPIOrigin)/api/push/register-token") else { return }
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")

        let payload: [String: String] = ["token": fcmToken, "platform": "ios"]
        request.httpBody = try? JSONSerialization.data(withJSONObject: payload)

        URLSession.shared.dataTask(with: request) { [weak self] _, response, error in
            guard let self = self else { return }
            if let error = error {
                print("[HanarPush] register-token network error: \(error.localizedDescription)")
                return
            }
            guard let http = response as? HTTPURLResponse else { return }
            if http.statusCode == 200 {
                self.lastPostedFCMToken = fcmToken
                UserDefaults.standard.removeObject(forKey: self.keyPendingFCMToken)
            } else {
                print("[HanarPush] register-token HTTP \(http.statusCode)")
            }
        }.resume()
    }

    // MARK: - Auth Deep Link

    @discardableResult
    private func handleHanarAuthURL(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "hanar",
              url.host?.lowercased() == "auth",
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let items = components.queryItems else {
            return false
        }

        guard let accessToken = items.first(where: { $0.name == "access_token" })?.value,
              !accessToken.isEmpty else {
            return true
        }

        let defaults = UserDefaults.standard
        defaults.set(accessToken, forKey: keyAccessToken)
        if let refresh = items.first(where: { $0.name == "refresh_token" })?.value, !refresh.isEmpty {
            defaults.set(refresh, forKey: keyRefreshToken)
        }
        if let expires = items.first(where: { $0.name == "expires_in" })?.value, !expires.isEmpty {
            defaults.set(expires, forKey: keyExpiresIn)
        }

        lastPostedFCMToken = nil
        flushPendingFCMRegistration()
        deliverFCMTokenToWebView()
        syncUnreadCountsToWebView()
        return true
    }

    private func handleNativeLogout() {
        let defaults = UserDefaults.standard
        let bearer = defaults.string(forKey: keyAccessToken)
        let fcmToken = currentFCMToken ?? defaults.string(forKey: keyPendingFCMToken)

        defaults.removeObject(forKey: keyAccessToken)
        defaults.removeObject(forKey: keyRefreshToken)
        defaults.removeObject(forKey: keyExpiresIn)
        defaults.removeObject(forKey: keyPendingFCMToken)
        lastPostedFCMToken = nil

        guard let bearer = bearer, !bearer.isEmpty,
              let token = fcmToken, !token.isEmpty,
              let url = URL(string: "\(hanarAPIOrigin)/api/push/unregister-token") else {
            return
        }

        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["token": token])

        URLSession.shared.dataTask(with: request) { _, response, error in
            if let error = error {
                print("[HanarPush] unregister-token network error: \(error.localizedDescription)")
                return
            }
            if let http = response as? HTTPURLResponse, http.statusCode != 200 {
                print("[HanarPush] unregister-token HTTP \(http.statusCode)")
            }
        }.resume()
    }

    // MARK: - WebView Bridge

    private var activeWebView: WKWebView? {
        guard let vc = window?.rootViewController as? CAPBridgeViewController else {
            return nil
        }
        return vc.bridge?.webView
    }

    private func attachWebViewBridges() {
        guard !bridgesAttached, let webView = activeWebView else { return }
        bridgesAttached = true

        let controller = webView.configuration.userContentController
        let names = ["HanarAppShare", "HanarAppOpenMaps", "HanarAppOpenUrl", "HanarAppNavigate", "HanarAppReady", "HanarAppLogout"]
        for name in names {
            controller.removeScriptMessageHandler(forName: name)
            controller.add(self, name: name)
        }

        let helperJS = """
        (function() {
          function post(name, payload) {
            try {
              if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers[name]) {
                window.webkit.messageHandlers[name].postMessage(payload);
              }
            } catch (e) {}
          }
          function sendShare(d) {
            var o = d || {};
            post('HanarAppShare', JSON.stringify({
              title: o.title != null ? String(o.title) : '',
              text: o.text != null ? String(o.text) : '',
              url: o.url != null ? String(o.url) : ''
            }));
          }
          if (!navigator.share) {
            navigator.share = function(d) { sendShare(d); return Promise.resolve(); };
          }
          if (window.HanarApp) {
            window.HanarApp.share = function(d) { sendShare(d); return Promise.resolve(); };
            window.HanarApp.openMaps = function(a) { if (a) post('HanarAppOpenMaps', String(a)); };
          }
        })();
        """
        let script = WKUserScript(source: helperJS, injectionTime: .atDocumentEnd, forMainFrameOnly: false)
        controller.addUserScript(script)

        let readyJS = """
        (function() {
          var tries = 0;
          function notifyReady() {
            try {
              if (window.HanarApp && typeof window.HanarApp.onToken === 'function') {
                if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.HanarAppReady) {
                  window.webkit.messageHandlers.HanarAppReady.postMessage('ready');
                }
                return;
              }
            } catch (e) {}
            if (++tries < 20) {
              setTimeout(notifyReady, 500);
            }
          }
          notifyReady();
        })();
        """
        let readyScript = WKUserScript(source: readyJS, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
        controller.addUserScript(readyScript)
        DispatchQueue.main.async {
            webView.evaluateJavaScript(readyJS, completionHandler: nil)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "HanarAppReady" {
            if let token = currentFCMToken ?? UserDefaults.standard.string(forKey: keyPendingFCMToken), !token.isEmpty {
                currentFCMToken = token
                deliverFCMTokenToWebView()
            } else {
                fetchFCMTokenAndSync()
            }
            syncUnreadCountsToWebView()
            return
        }

        if message.name == "HanarAppLogout" {
            handleNativeLogout()
            return
        }

        let raw = (message.body as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !raw.isEmpty else { return }

        switch message.name {
        case "HanarAppShare":
            handleShare(raw)
        case "HanarAppOpenMaps":
            let encoded = raw.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
            if let url = URL(string: "https://maps.apple.com/?q=\(encoded)") {
                openExternal(url)
            }
        case "HanarAppOpenUrl":
            if let url = URL(string: raw) {
                openExternal(url)
            }
        case "HanarAppNavigate":
            navigateInWebView(appendFromApp(raw))
        default:
            break
        }
    }

    private func handleShare(_ raw: String) {
        var title = ""
        var text = ""
        var urlString = ""
        if let data = raw.data(using: .utf8),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            title = json["title"] as? String ?? ""
            text = json["text"] as? String ?? ""
            urlString = json["url"] as? String ?? ""
        } else {
            text = raw
        }

        var items: [Any] = []
        let combined = [title, text].filter { !$0.isEmpty }.joined(separator: "\n\n")
        if !combined.isEmpty { items.append(combined) }
        if !urlString.isEmpty {
            if let url = URL(string: urlString) {
                items.append(url)
            } else {
                items.append(urlString)
            }
        }
        guard !items.isEmpty, let root = window?.rootViewController else { return }

        DispatchQueue.main.async {
            let activity = UIActivityViewController(activityItems: items, applicationActivities: nil)
            if let popover = activity.popoverPresentationController {
                popover.sourceView = root.view
                popover.sourceRect = CGRect(x: root.view.bounds.midX, y: root.view.bounds.midY, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
            root.present(activity, animated: true)
        }
    }

    private func deliverFCMTokenToWebView() {
        let resolved = currentFCMToken ?? UserDefaults.standard.string(forKey: keyPendingFCMToken)
        guard let token = resolved, !token.isEmpty, let webView = activeWebView else { return }
        guard let data = try? JSONSerialization.data(withJSONObject: [token]),
              let arr = String(data: data, encoding: .utf8) else { return }
        let escaped = String(arr.dropFirst().dropLast())
        let js = "(function(){if(window.HanarApp&&typeof window.HanarApp.onToken==='function'){window.HanarApp.onToken(\(escaped),\"ios\");}})();"
        DispatchQueue.main.async {
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func syncUnreadCountsToWebView() {
        guard let bearer = UserDefaults.standard.string(forKey: keyAccessToken), !bearer.isEmpty,
              let url = URL(string: "\(hanarAPIOrigin)/api/app/unread-counts") else {
            return
        }

        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = "GET"
        request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            guard let self = self,
                  error == nil,
                  let http = response as? HTTPURLResponse, http.statusCode == 200,
                  let data = data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let bell = json["bellNotificationsUnread"] as? Int,
                  let dms = json["directMessagesUnread"] as? Int,
                  let detailData = try? JSONSerialization.data(withJSONObject: [
                    "bellNotificationsUnread": bell,
                    "directMessagesUnread": dms
                  ]),
                  let detailJSON = String(data: detailData, encoding: .utf8) else {
                return
            }

            let js = "(function(){try{window.dispatchEvent(new CustomEvent('hanar:unread-counts',{detail:\(detailJSON)}));window.dispatchEvent(new CustomEvent('notifications:updated'));}catch(e){}})();"
            DispatchQueue.main.async {
                self.activeWebView?.evaluateJavaScript(js, completionHandler: nil)
            }
        }.resume()
    }

    // MARK: - Notification URL Resolution

    private func resolveURL(from userInfo: [AnyHashable: Any]) -> String? {
        if let url = nonEmptyString(userInfo["url"]) { return url }
        if let link = nonEmptyString(userInfo["link"]) { return link }
        if let path = nonEmptyString(userInfo["path"]) {
            if path.hasPrefix("http://") || path.hasPrefix("https://") { return path }
            let seg = path.hasPrefix("/") ? path : "/\(path)"
            return "\(hanarAPIOrigin)\(seg)"
        }
        guard let type = nonEmptyString(userInfo["type"])?.lowercased() else { return nil }
        let slug = nonEmptyString(userInfo["slug"])
        if type == "business", let slug = slug {
            return "\(hanarAPIOrigin)/business/\(slug)?platform=app"
        }
        if (type == "organization" || type == "org"), let slug = slug {
            return "\(hanarAPIOrigin)/organization/\(slug)?platform=app"
        }
        if type == "blast" || type == "promo" || type == "promotion" {
            let bid = nonEmptyString(userInfo["blast_id"]) ?? nonEmptyString(userInfo["id"])
            if let bid = bid, let enc = bid.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
                return "\(hanarAPIOrigin)/?platform=app&blast=\(enc)"
            }
        }
        let dmTypes: Set<String> = [
            "direct_message", "message", "dm", "chat", "conversation",
            "new_message", "new_dm", "inbox_message"
        ]
        if dmTypes.contains(type) {
            let keys = ["conversation_id", "conversationId", "thread_id", "chat_id", "room_id", "sender_id", "senderId", "id"]
            for k in keys {
                if let cid = nonEmptyString(userInfo[k]),
                   let enc = cid.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
                    return "\(hanarAPIOrigin)/messages?platform=app&conversation_id=\(enc)"
                }
            }
            return "\(hanarAPIOrigin)/messages?platform=app"
        }
        return nil
    }

    private func nonEmptyString(_ value: Any?) -> String? {
        guard let value = value else { return nil }
        let str = String(describing: value).trimmingCharacters(in: .whitespacesAndNewlines)
        return str.isEmpty ? nil : str
    }

    private func appendFromApp(_ rawURL: String) -> String {
        guard var components = URLComponents(string: rawURL) else { return rawURL }
        let items = components.queryItems ?? []
        if items.contains(where: { $0.name == "from" }) { return rawURL }
        components.queryItems = items + [URLQueryItem(name: "from", value: "app")]
        return components.url?.absoluteString ?? rawURL
    }

    private func navigateInWebView(_ rawURL: String) {
        guard let url = URL(string: rawURL) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.activeWebView?.load(URLRequest(url: url))
        }
    }

    private func openExternal(_ url: URL) {
        DispatchQueue.main.async {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
    }
}

#if canImport(FirebaseMessaging)
extension AppDelegate: MessagingDelegate {
    func messaging(_ messaging: Messaging, didReceiveRegistrationToken fcmToken: String?) {
        guard let token = fcmToken, !token.isEmpty else { return }
        currentFCMToken = token
        registerFCMTokenWithBackend(token)
        deliverFCMTokenToWebView()
    }
}
#endif
