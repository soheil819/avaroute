import AppKit
import SwiftUI

/// A slim client window using the usable display height (not a separate fullscreen Space).
/// Each new window is positioned once, leaving existing user gestures and sheets alone.
@MainActor struct AvaCompactWindow: NSViewRepresentable {
    static let minimumWidth:CGFloat = 340
    static let minimumHeight:CGFloat = 520

    func makeNSView(context: Context) -> SizingView { SizingView() }
    func updateNSView(_ nsView: SizingView, context: Context) {}

    @MainActor final class SizingView:NSView {
        private weak var configuredWindow:NSWindow?
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            guard let window, configuredWindow !== window else {return}
            configuredWindow=window
            // Run after SwiftUI applies the scene's initial/restored content size.
            DispatchQueue.main.asyncAfter(deadline:.now()+0.12) { [weak self,weak window] in
                guard let self,let window,self.window === window,
                      let screen=window.screen ?? NSScreen.main else {return}
                let visible=screen.visibleFrame
                let width=min(AvaCompactWindow.minimumWidth,visible.width)
                let x=min(max(window.frame.minX,visible.minX),visible.maxX-width)
                window.setFrame(NSRect(x:x,y:visible.minY,width:width,height:visible.height),
                                display:true,animate:false)
            }
        }
    }
}
