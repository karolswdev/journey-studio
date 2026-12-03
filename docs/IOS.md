# iOS Simulator Support

Journey Studio can record, run, and film journeys against native or hybrid iOS apps running in the iOS Simulator using the same journey file format as web.

## 1. Add the Swift Agent to Your UI Test Target

Copy [`ios/JourneyStudioAgent.swift`](../ios/JourneyStudioAgent.swift) into your Xcode UI test target. It is a single self-contained Swift file with zero external dependencies, and automatically skips itself when run outside Journey Studio.

When launched with `TEST_RUNNER_JOURNEY_AGENT_PORT=<port>`, it runs a local HTTP server inside the simulator exposing `/status`, `/launch`, `/open`, `/tap`, `/swipe`, `/type`, `/find`, `/act`, `/tree`, `/screenshot`, `/terminate`, and `/shutdown`.

## 2. Configure `journey.config.mjs`

Add an iOS viewport and point `ios.agent.command` at a script that runs `xcodebuild test -only-testing:<UITestTarget>/JourneyStudioAgent/testServe` (forwarding `JOURNEY_AGENT_PORT` as `TEST_RUNNER_JOURNEY_AGENT_PORT`):

```js
export default defineConfig({
  baseURL: "http://localhost:3000",
  viewports: {
    desktop: { label: "Desktop", width: 1280, height: 800 },
    iphone: { label: "iPhone app (simulator)", platform: "ios" },
  },
  ios: {
    bundleId: "com.example.app",
    agent: { command: "bash scripts/run-ios-journey-agent.sh", port: 4788 },
    deepLink: (path) => `myapp://open?route=${encodeURIComponent(path)}`,
  },
});
```

In a setup's `enter` / `prepare` hook, iOS runs receive `platform: "ios"` and a `device` handle — call `device.launch({ arguments, environment })` to launch your app pointing at your test backend or seeded session.

## 3. Recording & Running

- Create a journey in the Studio with **Runs on → iPhone app**. The simulator screen streams into the stage; taps, typing, and checks record via the iOS accessibility tree (`{ "role": "button", "name": "Add" }`, `{ "label": "Name" }`, `{ "text": "..." }`). Controls must have an accessibility label to be recorded.
- Filter by platform in CLI / CI:

```sh
npx journey-studio run --platform ios          # Run iOS simulator journeys (macOS)
npx journey-studio run --platform web          # Run web journeys only (Linux CI)
npx journey-studio run --platform ios --film   # Record 60 fps H.264 simulator video with tap overlays
```

`--color-scheme dark|light` switches the simulator appearance (`simctl ui appearance`) for the run and restores it afterwards.

## Platform Differences & Current Status

- **Single simulator queue:** iOS runs execute serially and wait if a live iOS recording session is active.
- **Unsupported web-only primitives:** `hover`, `select`, `url` checks, `within`, and `css` locators do not apply on iOS; only the Return key is supported for `press`.
- **Film recording:** Uses `xcrun simctl io recordVideo` with Homebrew `ffmpeg` (requires `fps`, `trim`, `select`, `setpts`, `overlay`, `tpad` filters). See [`docs/FILM.md`](FILM.md) for timing details.
- **Maturity note:** The Node runner, live session, and film encoder are thoroughly covered by automated tests against a mock agent (`test/ios.test.mjs`); real-simulator testing requires a macOS host with Xcode and CoreSimulator configured.
