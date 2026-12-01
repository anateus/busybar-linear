# Linear for BUSY Bar

> [!NOTE]
> **Unofficial community app.** This project is not affiliated with, endorsed by, or supported by Linear Orbit, Inc. "Linear" is a trademark of its respective owner and is used here only to describe compatibility with the Linear API.

Browse your Linear **My Issues / Assigned** directly on the BUSY Bar from most urgent to least urgent, mark an issue **In Progress** to display it as your live **BUSY** status on the bar, and mark it **Done** with the big Start/Pause button.

## Features

- **Priority-ordered queue**: fetches assigned open issues in strict urgency order (**Urgent → High → Medium → Low → No priority**) using small GraphQL batches that lazily load more as you scroll.
- **Auto-grab active work**: if an assigned issue is already `In Progress` (`started`) in Linear, the app automatically grabs it as your active **BUSY** status.
- **Live BUSY status on the bar**: front 72×16 RGB display shows a red **ON IT** badge with the acquired Linear issue code (e.g. `ENG-412`) and scrolling title; back 160×80 OLED shows wrapped title, priority, workflow state, project/label, and control hints.
- **Task Done celebration & remote sync**: completing an issue on the bar—or closing it from Linear on your computer or phone—triggers a 72×16 RGB checkmark + confetti celebration animation, LED flash, and chime. Remote starts, pauses, and newly assigned issues also surface brief status banners. Syncs every **1 min** by default (configurable down to **30 sec** in **Apps → Linear → Sync every**, or anytime via **Hold OK**).
- **Configurable Start & Pause actions**: choose in **Apps → Linear → Task Actions** whether picking up an issue marks it **In Progress**, marks it **In Progress + moves into the current cycle**, **only moves into the current cycle**, or **only sets ON IT on the bar**—and similarly whether **Pause** moves it back to **Todo**, moves to **Todo + leaves the current cycle**, **leaves the current cycle only**, or **clears ON IT only**. Optionally set an **ON IT label** (e.g. `on-it`) to sync the active ON IT state bidirectionally with Linear labels.
- **One-button completion**: press the big **Start / Pause** button to mark the active issue **Done** in Linear and advance to the next most urgent issue.
- **Open on computer**: short-press the scroll wheel (**OK**) to send `linear://<workspace>/issue/<identifier>` to your Mac via a zero-idle-process `launchd` socket-activated one-shot handler.
- **Demo mode**: set the API key to `demo` to try scrolling, starting, and completing issues without a Linear API key.

## Controls

- **Scroll Wheel**: step through your assigned issues one by one (most urgent to least urgent). Inside a confirmation menu, cycles through actions (`DONE` / `PAUSE` / `BACK`, or `START` / `BACK`).
- **Start / Pause** (big button):
  - On the active **ON IT** issue (or when scrolled onto an In Progress issue): opens the action menu (`DONE`, `PAUSE` → moves back to Todo, `BACK` → cancel).
  - While browsing an unstarted/backlog issue: opens the start menu (`START` → moves to In Progress, `BACK` → cancel).
  - Inside a confirmation menu: confirms the selected option.
- **OK** (wheel click):
  - On the active **ON IT** screen or while browsing: sends `linear://<workspace>/issue/<identifier>` to your linked computer to open the displayed issue in Linear.
  - Inside a confirmation menu: confirms the selected option.
- **Hold OK**: refreshes your issues from Linear immediately (and picks up updated opener settings).
- **Back**: cancels a confirmation menu, returns to the active **ON IT** screen when browsing, or exits the app.

## Setup

1. Create a Linear Personal API key in **Linear → Settings → Security & access → Personal API keys**.
2. Open your BUSY Bar's web interface (`http://10.0.4.20` over USB, or your bar's Wi-Fi IP), go to **Apps → Linear**, and paste your API key (or type `demo`).
3. Launch **Linear** from the **APPS** menu on your BUSY Bar.

### Optional: Open issues on your Mac (wheel short-press)

To open `linear://<workspace>/issue/<identifier>` on your Mac with **no resident daemon**, install the `launchd` socket-activated (`inetdCompatibility`) handler:

```sh
pnpm run opener:install                     # installs LaunchAgent + prints Opener URL & token
bash tools/install-opener.sh install --configure-bar  # also pushes Opener URL + token to USB BUSY Bar
pnpm run opener:status                      # inspect LaunchAgent status and health check
pnpm run opener:uninstall                   # remove LaunchAgent, script, and token
```

`launchd` holds the TCP port (default `47821`) and only spawns `linear-opener.pl` (using macOS's built-in `/usr/bin/perl`) for a single request when you click the wheel. Requests must include the generated `X-Opener-Token` secret and pass a strict `^linear://<workspace>/issue/<id>$` allowlist before invoking `/usr/bin/open`.

## Development (pnpm)

```sh
pnpm install
pnpm run typecheck
pnpm test
pnpm run build          # produces dist/app.mkatsevman.linear.tgz
pnpm run usb:deploy     # build, install, and launch on USB BUSY Bar (10.0.4.20) via curl
pnpm run usb:run        # launch installed app on USB BUSY Bar
pnpm run usb:stop       # stop running app on USB BUSY Bar
pnpm run opener:install # install macOS launchd socket-activated opener
```

You can also target a Wi-Fi BUSY Bar with `BUSY_ADDR=192.168.1.42 BUSY_PASSWORD=... pnpm run usb:deploy`, or use `pnpm run app:install` / `app:run` via `busy-cli`.

Made for [BUSY Bar](https://busy.app).
