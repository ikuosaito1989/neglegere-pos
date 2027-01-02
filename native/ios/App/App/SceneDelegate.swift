import UIKit
import WebKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = PosBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}


// Local Capacitor plugin: uses UIKit interaction generators, not raw vibration.
// Missing hardware or disabled system feedback leaves the interaction silent.
@objc(PosFeedbackPlugin)
final class PosFeedbackPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PosFeedbackPlugin"
    public let jsName = "PosFeedback"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "acknowledge", returnType: CAPPluginReturnPromise)
    ]
    @objc func acknowledge(_ call: CAPPluginCall) {
        let kind = call.getString("kind") ?? ""
        DispatchQueue.main.async {
            guard UIApplication.shared.applicationState == .active else {
                call.resolve()
                return
            }
            switch kind {
            case "scan", "menu":
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            case "checkout":
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "error":
                UINotificationFeedbackGenerator().notificationOccurred(.warning)
            default: break
            }
            call.resolve()
        }
    }
}

final class PosBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        // POS owns its in-app right-swipe navigation; do not show a second
        // WKWebView history snapshot over the same settings surface.
        webView?.allowsBackForwardNavigationGestures = false
        bridge?.registerPluginInstance(PosFeedbackPlugin())
    }
}
