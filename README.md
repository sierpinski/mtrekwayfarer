# MTREK: Wayfarer

*In memory of Chuck L. Peterson, creator of MTREK.*

MTREK: Wayfarer is a multiplayer starship command game inspired by the telnet classic MTREK. The Meridian Accord's Wayfarer Initiative has put you, one human captain, in command of a warship run by an AI mind called **VESTA**. You give orders by voice or keyboard from a 3D command deck. You fight Corsairs and the Hollow, dock at starbases, orbit planets, take contracts, and buy upgrades, escort ships, apartments, estates and orbital docks. The galaxy is procedurally generated and 200 × 200 sectors wide.

## Quick start (solo)

1. Install [Node.js](https://nodejs.org) 18 or newer.
2. In this folder, run `npm install` once, then `npm start`. On Windows you can double-click `start.bat` instead.
3. Open **http://localhost:7777** in **Chrome or Edge**. You need one of these browsers for voice recognition.
4. Create your captain, then click **Host & Play**.

## Playing with a friend

* **Host:** run `npm start` and click **Host & Play**. The console prints your LAN address, for example `192.168.0.40:7777`.
* **Friend:** installs the game the same way, runs `npm start`, opens `http://localhost:7777`, and enters the host's IP under **Join Game**.
* Every player runs their own copy because browsers only allow microphone access on `localhost`. The copy just serves the page. The host's server runs the shared galaxy.
* On a LAN this works as is. Over the internet, the host has to forward TCP port **7777** on their router and give the friend their public IP. A VPN such as Tailscale or ZeroTier also works and avoids port forwarding.
* To use a different port, run `PORT=8000 npm start`. To start a new galaxy, delete `data/world.json`. Captain saves are in `data/players/`.

## Giving orders

Hold **V**, or click the mic, and speak. For hands-free play, turn on **Open Mic**. You can also press **Enter** and type. Starting with "Computer" is optional, and you can chain orders with "and".

| Station | Examples |
|---|---|
| Helm | "set course for the nearest starbase" → "engage", "take us to Tessary four", "set course for sector 104 88", "go home", "set course for our contract", "warp 6", "full impulse", "all stop", "heading two seven zero", "come about", "orbit", "dock", "undock" |
| Tactical | "attack", "red alert", "raise shields", "target the nearest hostile", "fire phasers", "launch all torpedoes", "scan", "escorts attack" |
| Comms | "hail the starbase", "hail the planet", then "request docking", "any work?", "news", "tell me about your people", "accept contract 2", "end transmission" |
| Ops | "status report", "where are we", "market", "buy a shield upgrade", "buy an escort", "purchase an apartment", "buy an orbital dock", "galaxy map", "tell me about the Khoss" |

Keyboard: W/S throttle · A/D turn · 1–9 warp · 0 stop · Space phasers · T torpedo (Shift+T all) · Tab target · R shields · H hail · O orbit · K dock · E engage · M map · C camera. Drag the viewscreen to look around and scroll to zoom.

## How it's built

* `shared/galaxy.js` builds the whole universe from hash functions: factions, lore, stars, planets, starbases, people, missions and prices. The server and the client run the same code, so the galaxy is never sent over the network. Only ships move.
* `server/` runs a 20 Hz authoritative simulation: ships, NPC AI, escorts, torpedoes, starbase defenses, economy and saves. It only spawns NPCs near players.
* `client/` has a Three.js viewscreen with procedural ship models, noise-textured planets and a floating origin for the large coordinates. It also has the command-deck UI, 2D procedural portraits, synthesized sound effects, the Web Speech voice layer and a natural-language order parser.

No art assets are used. Everything is generated.
