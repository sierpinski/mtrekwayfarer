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

Hold **V**, or the mic button, and speak. For hands-free play, turn on **Open Mic**. You can also press **Enter** and type. Starting with "Computer" is optional, and you can chain orders with "and".

* Any new order, key press, button click or mic key-up interrupts whoever is talking.
* On open mic, anything that sounds like the ship's own voice echoing back is ignored. If you talk over it, playback stops.
* When an order isn't understood, you hear a short error tone. VESTA only says a brief line ("Say again?") on the first miss.

| Station | Examples |
|---|---|
| Navigate | "nearest starbase", "closest planet", "take me to the nearest settled world", "nearest Sarn port", "next star system", "Tessary four" (a place name alone goes there), "80 87" (sector coordinates), "go home", "set course for our contract", "warp 6", "full speed", "speed up", "slow down", "all stop", "heading 270", "come about", "orbit", "dock", "follow the target" |
| Fight | "attack", "intercept the Reaver", "fire at will", "hold fire", "fire phasers", "launch all torpedoes", "target nearest hostile", "evasive maneuvers", "retreat", "divert power to shields", "all power to weapons", "balance power", "escorts attack" |
| Talk | "hail the starbase", "hail the planet", then "request docking", "any work?", "the second one", "news", "goodbye" |
| Ops | "status report", "where are we", "scan", "market", "buy a shield upgrade", "buy an escort", "purchase an apartment", "buy an orbital dock", "galaxy map", "tell me about the Khoss" |

Keyboard: W/S throttle · A/D turn · 1–9 warp · 0 stop · Space phasers · T torpedo (Shift+T all) · F fire at will · Tab target · R shields · H hail · O orbit · K dock · E engage · M map · C camera. Drag the viewscreen to look around and scroll to zoom.

### Ship systems

* **Auto-defense** is on by default. When anything locks onto you or fires on you, the ship raises shields, goes to red alert and targets the attacker. When the fight is over, it stands down.
* **Fire at will**: phasers fire on their own at hostile targets in range.
* **Power routing**:
  * Shields: 2.5× shield regeneration.
  * Weapons: +30% damage and faster recharge.
  * Engines: +35% impulse, tighter turns and cheaper warp.
* **Damage control** slowly repairs the hull when you're out of combat.
* **Salvage pods** drop from wrecks. Fly close and they're tractored in for credits, and sometimes torpedoes.
* Your fire-at-will, auto-defense and power settings are saved with your captain.

## How it's built

* `shared/galaxy.js` builds the whole universe from hash functions: factions, lore, stars, planets, starbases, people, missions and prices. The server and the client run the same code, so the galaxy is never sent over the network. Only ships move.
* `server/` runs a 20 Hz authoritative simulation: ships, NPC AI, escorts, torpedoes, starbase defenses, economy and saves. It only spawns NPCs near players.
* `client/` has a Three.js viewscreen with bloom, environment lighting, procedural hull textures, noise-generated planets with clouds and city lights, engine trails and a floating origin for the large coordinates. It also has the command-deck instruments, 2D procedural portraits, a synthesized sound design with reverb and a speed-driven engine loop, the Web Speech voice layer and a natural-language order parser.

No art assets are used. Everything is generated.
