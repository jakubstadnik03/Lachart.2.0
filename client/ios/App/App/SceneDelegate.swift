//
//  SceneDelegate.swift
//  App
//
//  Apps built with Xcode 27 must use the scene life cycle or iOS 27 refuses to
//  launch them. Capacitor only ships this from 8.5 and we are on 6, so the links
//  iOS now delivers here are handed on to the same Capacitor proxy as before.
//  The window itself comes from Main.storyboard (see Info.plist).
//

import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        // Some plugins still look for the window on the app delegate.
        (UIApplication.shared.delegate as? AppDelegate)?.window = window

        // A link that launched the app arrives before the plugins listen for it.
        // Loading the view creates them, so the link is not lost.
        window?.rootViewController?.loadViewIfNeeded()
        forward(connectionOptions.urlContexts)
        connectionOptions.userActivities.forEach(forward)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        forward(URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        forward(userActivity)
    }

    private func forward(_ contexts: Set<UIOpenURLContext>) {
        for context in contexts {
            var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
            if let source = context.options.sourceApplication { options[.sourceApplication] = source }
            if let annotation = context.options.annotation { options[.annotation] = annotation }
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: context.url, options: options)
        }
    }

    private func forward(_ activity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: activity, restorationHandler: { _ in })
    }
}
