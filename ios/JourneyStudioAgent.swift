// Journey Studio's hands on the iOS simulator.
//
// Add this file to your app's UI test target. Journey Studio starts it as a long-running test
// (`-only-testing:<Target>/JourneyStudioAgent/testServe`) and sends it commands over localhost:
// launch the app, tap, type, read what is on screen. Outside Journey Studio the test skips itself,
// so it never slows down or blocks your normal test runs.
//
// No app code changes and no third-party dependencies: it uses XCUITest and Network.framework.
import Network
import XCTest

final class JourneyStudioAgent: XCTestCase {
    func testServe() throws {
        let env = ProcessInfo.processInfo.environment
        guard let text = env["JOURNEY_AGENT_PORT"], let port = UInt16(text) else {
            throw XCTSkip("Started by Journey Studio only.")
        }
        continueAfterFailure = true
        let server = try JourneyAgentServer(port: port)
        server.start()
        let agent = JourneyAgent()
        var idleSince = Date()
        // Everything XCUITest does must happen on this thread, so requests are handled here one at a time.
        while !agent.finished {
            if let request = server.next() {
                idleSince = Date()
                let response = agent.handle(request)
                server.reply(to: request, with: response)
            } else {
                RunLoop.current.run(until: Date().addingTimeInterval(0.01))
                // A Studio that went away should not leave a simulator test running forever.
                if Date().timeIntervalSince(idleSince) > 30 * 60 { break }
            }
        }
        server.stop()
    }
}

// MARK: - A very small HTTP server

struct JourneyAgentRequest {
    let method: String
    let path: String
    let query: [String: String]
    let body: [String: Any]
    let connection: NWConnection
}

struct JourneyAgentResponse {
    var status = 200
    var json: [String: Any]?
    var data: Data?
    var contentType = "application/json"

    static func ok(_ json: [String: Any] = [:]) -> JourneyAgentResponse { JourneyAgentResponse(json: json) }
    static func fail(_ message: String, status: Int = 422, extra: [String: Any] = [:]) -> JourneyAgentResponse {
        var body = extra
        body["error"] = message
        return JourneyAgentResponse(status: status, json: body)
    }
}

final class JourneyAgentServer {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "journey-agent")
    private let lock = NSLock()
    private var pending: [JourneyAgentRequest] = []

    init(port: UInt16) throws {
        let parameters = NWParameters.tcp
        parameters.allowLocalEndpointReuse = true
        listener = try NWListener(using: parameters, on: NWEndpoint.Port(rawValue: port)!)
    }

    func start() {
        listener.newConnectionHandler = { [weak self] connection in
            connection.start(queue: self?.queue ?? .main)
            self?.read(connection, buffer: Data())
        }
        listener.start(queue: queue)
    }

    func stop() { listener.cancel() }

    func next() -> JourneyAgentRequest? {
        lock.lock()
        defer { lock.unlock() }
        return pending.isEmpty ? nil : pending.removeFirst()
    }

    private func read(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] data, _, complete, error in
            guard let self else { return }
            var buffer = buffer
            if let data { buffer.append(data) }
            if let request = self.parse(buffer, connection: connection) {
                self.lock.lock()
                self.pending.append(request)
                self.lock.unlock()
            } else if complete || error != nil {
                connection.cancel()
            } else {
                self.read(connection, buffer: buffer)
            }
        }
    }

    private func parse(_ buffer: Data, connection: NWConnection) -> JourneyAgentRequest? {
        guard let split = buffer.range(of: Data("\r\n\r\n".utf8)),
              let head = String(data: buffer.subdata(in: 0..<split.lowerBound), encoding: .utf8) else { return nil }
        let lines = head.components(separatedBy: "\r\n")
        let first = lines[0].components(separatedBy: " ")
        guard first.count >= 2 else { return nil }
        var length = 0
        for line in lines.dropFirst() {
            let parts = line.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
            if parts.count == 2, parts[0].lowercased() == "content-length" { length = Int(parts[1]) ?? 0 }
        }
        let bodyData = buffer.subdata(in: split.upperBound..<buffer.count)
        guard bodyData.count >= length else { return nil }
        let components = URLComponents(string: first[1])
        var query: [String: String] = [:]
        for item in components?.queryItems ?? [] { query[item.name] = item.value ?? "" }
        let body = (try? JSONSerialization.jsonObject(with: bodyData.prefix(length))) as? [String: Any] ?? [:]
        return JourneyAgentRequest(method: first[0], path: components?.path ?? first[1], query: query, body: body, connection: connection)
    }

    func reply(to request: JourneyAgentRequest, with response: JourneyAgentResponse) {
        let payload = response.data ?? (try? JSONSerialization.data(withJSONObject: response.json ?? [:])) ?? Data("{}".utf8)
        var head = "HTTP/1.1 \(response.status) \(response.status == 200 ? "OK" : "Error")\r\n"
        head += "Content-Type: \(response.contentType)\r\nContent-Length: \(payload.count)\r\nConnection: close\r\n\r\n"
        var out = Data(head.utf8)
        out.append(payload)
        request.connection.send(content: out, completion: .contentProcessed { _ in request.connection.cancel() })
    }
}

// MARK: - What the agent can do

final class JourneyAgent {
    private var app: XCUIApplication?
    private(set) var finished = false

    func handle(_ request: JourneyAgentRequest) -> JourneyAgentResponse {
        let body = request.body
        switch request.path {
        case "/status":
            return .ok(["ok": true, "screen": screen(), "running": app?.state == .runningForeground])
        case "/shutdown":
            app?.terminate()
            finished = true
            return .ok()
        case "/launch":
            return launch(body)
        case "/terminate":
            app?.terminate()
            return .ok()
        case "/screenshot":
            let quality = CGFloat(Double(request.query["quality"] ?? "") ?? 0.7)
            guard let data = XCUIScreen.main.screenshot().image.jpegData(compressionQuality: quality) else { return .fail("No screenshot.") }
            return JourneyAgentResponse(data: data, contentType: "image/jpeg")
        default:
            break
        }
        guard let app else { return .fail("The app has not been launched yet.", status: 409) }
        switch request.path {
        case "/open":
            guard let url = URL(string: body["url"] as? String ?? "") else { return .fail("That is not an address.") }
            if #available(iOS 16.4, *) { app.open(url) } else { return .fail("Opening an address needs iOS 16.4 or newer.") }
            return .ok()
        case "/tree":
            return tree(app)
        case "/tap":
            point(body, in: app).tap()
            return .ok()
        case "/swipe":
            let from = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: number(body["x1"]), dy: number(body["y1"])))
            let to = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: number(body["x2"]), dy: number(body["y2"])))
            from.press(forDuration: 0.05, thenDragTo: to)
            return .ok()
        case "/type":
            app.typeText(body["text"] as? String ?? "")
            return .ok()
        case "/find":
            return find(body, in: app)
        case "/act":
            return act(body, in: app)
        default:
            return .fail("Unknown command \(request.path).", status: 404)
        }
    }

    private func number(_ value: Any?) -> CGFloat { CGFloat((value as? NSNumber)?.doubleValue ?? 0) }

    private func point(_ body: [String: Any], in app: XCUIApplication) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: number(body["x"]), dy: number(body["y"])))
    }

    private func screen() -> [String: Any] {
        let image = XCUIScreen.main.screenshot().image
        return ["width": image.size.width, "height": image.size.height, "scale": image.scale]
    }

    private func launch(_ body: [String: Any]) -> JourneyAgentResponse {
        let next: XCUIApplication
        if let bundle = body["bundleId"] as? String, !bundle.isEmpty { next = XCUIApplication(bundleIdentifier: bundle) } else { next = XCUIApplication() }
        if next.state != .notRunning { next.terminate() }
        next.launchArguments = body["arguments"] as? [String] ?? []
        next.launchEnvironment = body["environment"] as? [String: String] ?? [:]
        next.launch()
        guard next.wait(for: .runningForeground, timeout: 30) else { return .fail("The app did not come to the foreground.") }
        app = next
        return .ok(["screen": screen()])
    }

    // MARK: Finding elements

    private static let names: [XCUIElement.ElementType: String] = [
        .button: "button", .link: "link", .staticText: "text", .textField: "textbox", .secureTextField: "textbox",
        .textView: "textbox", .searchField: "textbox", .switch: "switch", .checkBox: "checkbox", .image: "img",
        .tab: "tab", .tabBar: "tablist", .cell: "cell", .slider: "slider", .alert: "alert", .sheet: "sheet",
        .navigationBar: "navigation", .key: "key", .keyboard: "keyboard", .webView: "webview", .other: "other",
        .radioButton: "radio", .picker: "picker", .pickerWheel: "picker", .menuItem: "menuitem", .toggle: "switch",
    ]

    private func types(for role: String) -> [XCUIElement.ElementType] {
        switch role {
        case "button": return [.button]
        case "link": return [.link]
        case "textbox", "searchbox": return [.textField, .secureTextField, .textView, .searchField]
        case "checkbox": return [.checkBox, .switch]
        case "switch": return [.switch, .toggle]
        case "img": return [.image]
        case "tab": return [.tab, .button]
        case "radio": return [.radioButton]
        case "text", "heading": return [.staticText]
        default: return [.any]
        }
    }

    /// Every query that could be the element a locator describes, most specific first.
    private func queries(_ locator: [String: Any], in app: XCUIApplication) -> [XCUIElementQuery] {
        let exact = (locator["exact"] as? Bool) != false
        func labelled(_ value: String) -> NSPredicate {
            exact ? NSPredicate(format: "label == %@", value) : NSPredicate(format: "label CONTAINS[c] %@", value)
        }
        if let id = locator["testId"] as? String {
            return [app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@", id))]
        }
        if let role = locator["role"] as? String {
            let name = locator["name"] as? String
            return types(for: role).map { type in
                let all = app.descendants(matching: type)
                return name.map { all.matching(labelled($0)) } ?? all
            }
        }
        if let label = (locator["label"] as? String) ?? (locator["placeholder"] as? String) {
            let field = exact
                ? NSPredicate(format: "label == %@ OR placeholderValue == %@", label, label)
                : NSPredicate(format: "label CONTAINS[c] %@ OR placeholderValue CONTAINS[c] %@", label, label)
            return types(for: "textbox").map { app.descendants(matching: $0).matching(field) } + [app.descendants(matching: .any).matching(labelled(label))]
        }
        if let text = (locator["text"] as? String) ?? (locator["altText"] as? String) ?? (locator["title"] as? String) {
            let either = exact
                ? NSPredicate(format: "label == %@ OR value == %@", text, text)
                : NSPredicate(format: "label CONTAINS[c] %@ OR value CONTAINS[c] %@", text, text)
            return [app.staticTexts.matching(labelled(text)), app.descendants(matching: .any).matching(either)]
        }
        return []
    }

    private func onScreen(_ element: XCUIElement) -> Bool { element.exists && !element.frame.isEmpty }

    private func resolve(_ locator: [String: Any], in app: XCUIApplication, timeout: TimeInterval) -> (element: XCUIElement?, count: Int) {
        let all = queries(locator, in: app)
        let nth = (locator["nth"] as? NSNumber)?.intValue
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            for query in all {
                let element = nth.map { query.element(boundBy: $0) } ?? query.firstMatch
                if onScreen(element) { return (element, nth == nil ? query.count : 1) }
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        } while Date() < deadline
        return (nil, 0)
    }

    private func rect(_ frame: CGRect) -> [String: Any] {
        ["x": frame.origin.x, "y": frame.origin.y, "width": frame.size.width, "height": frame.size.height]
    }

    private func find(_ body: [String: Any], in app: XCUIApplication) -> JourneyAgentResponse {
        let locator = body["locator"] as? [String: Any] ?? [:]
        let timeout = number(body["timeout"]) / 1000
        if body["state"] as? String == "hidden" {
            let deadline = Date().addingTimeInterval(TimeInterval(timeout))
            repeat {
                if resolve(locator, in: app, timeout: 0).element == nil { return .ok(["found": false]) }
                RunLoop.current.run(until: Date().addingTimeInterval(0.2))
            } while Date() < deadline
            return .fail("still-visible")
        }
        let found = resolve(locator, in: app, timeout: TimeInterval(timeout))
        guard let element = found.element else { return .fail("not-found") }
        return .ok(["found": true, "count": found.count, "box": rect(element.frame), "value": element.value as? String ?? "", "enabled": element.isEnabled])
    }

    /// Brings an element that is on the page but off the screen into view by swiping, as a thumb would.
    private func reveal(_ element: XCUIElement, in app: XCUIApplication) {
        let bounds = app.frame
        for _ in 0..<8 {
            let frame = element.frame
            let top = bounds.minY + bounds.height * 0.14, bottom = bounds.maxY - bounds.height * 0.2
            if frame.midY >= top && frame.midY <= bottom { return }
            let up = frame.midY > bottom
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: up ? 0.7 : 0.35))
            let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: up ? 0.35 : 0.7))
            start.press(forDuration: 0.05, thenDragTo: end)
            RunLoop.current.run(until: Date().addingTimeInterval(0.35))
            if !element.exists { return }
        }
    }

    private func act(_ body: [String: Any], in app: XCUIApplication) -> JourneyAgentResponse {
        let action = body["action"] as? String ?? "tap"
        if action == "press" {
            let key = body["key"] as? String ?? "Enter"
            guard key == "Enter" || key == "Return" else { return .fail("Only the Return key can be pressed on iOS.") }
            app.typeText("\n")
            return .ok()
        }
        let locator = body["locator"] as? [String: Any] ?? [:]
        let found = resolve(locator, in: app, timeout: TimeInterval(number(body["timeout"]) / 1000))
        guard let element = found.element else { return .fail("not-found") }
        reveal(element, in: app)
        guard element.exists else { return .fail("not-found") }
        let box = rect(element.frame)
        switch action {
        case "tap":
            element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        case "fill":
            // Tap near the end so the caret lands after any existing text, then clear and type through the
            // app: keys sent this way reach the page's own input handlers inside a web view.
            element.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
            RunLoop.current.run(until: Date().addingTimeInterval(0.7))
            let existing = (element.value as? String) ?? ""
            let placeholder = element.placeholderValue ?? ""
            let clear = existing.isEmpty || existing == placeholder ? 0 : existing.count + 2
            if clear > 0 { app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: clear)) }
            app.typeText(body["text"] as? String ?? "")
        default:
            return .fail("Unknown action \(action).")
        }
        return .ok(["box": box, "count": found.count])
    }

    // MARK: Reading the screen

    private func tree(_ app: XCUIApplication) -> JourneyAgentResponse {
        guard let snapshot = try? app.snapshot() else { return .fail("The screen could not be read.") }
        var out: [[String: Any]] = []
        func walk(_ node: XCUIElementSnapshot, depth: Int) {
            guard out.count < 900 else { return }
            let name = JourneyAgent.names[node.elementType]
            let label = node.label
            let value = node.value as? String ?? ""
            let frame = node.frame
            if !frame.isEmpty, name != nil, name != "other" || !label.isEmpty || !node.identifier.isEmpty {
                out.append([
                    "type": name ?? "other", "label": label, "id": node.identifier, "value": value,
                    "placeholder": node.placeholderValue ?? "", "enabled": node.isEnabled, "depth": depth,
                    "secure": node.elementType == .secureTextField, "box": rect(frame),
                ])
            }
            for child in node.children { walk(child, depth: depth + 1) }
        }
        walk(snapshot, depth: 0)
        return .ok(["elements": out, "screen": ["width": app.frame.width, "height": app.frame.height]])
    }
}
