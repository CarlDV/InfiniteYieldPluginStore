# Infinite Yield Plugin Store

An unofficial directory and workspace for Infinite Yield plugins.

## Links
- **Website:** [here](https://iyplugins.pages.dev)
- **Plugin Maker:** [here](https://iyplugins.pages.dev/maker)
- **API Documentation:** [here](https://iyplugins.pages.dev/api)

## Features
- **Plugin Hub:** Browse community plugins synced directly from the Infinite Yield Discord server, as a 3D scene and as a searchable catalogue.
- **Plugin Maker:** A visual editor built with Monaco for writing and exporting plugins. It can also open and remix existing ones.
- **In-game Store:** Search, sort, install and remove plugins without leaving Roblox. Run this once, then type `;iystore`:
  ```lua
  loadstring(game:HttpGet("https://iyplugins.pages.dev/lua/pluginsetup.lua"))()
  ```
- **Developer API:** Lightweight JSON endpoints for fetching catalog data in Luau.

## Adding Plugins
Upload your plugin file to the appropriate channel in the Infinite Yield Discord server. The site is synchronized periodically. Mention [@ymaw.1 (syh)](https://discord.com/users/857699215278866492) on Discord to request a manual sync.

## Project Structure
The site is plain HTML, CSS and JavaScript modules. There is no build step.

- `/index.html`, `/authors.html`, `/maker.html`, `/api.html`, `/tutorial.html`: The pages.
- `/css`: `base.css` has the colours, type and shared components. `store.css`, `docs.css` and `maker.css` add what each page needs.
- `/js/stage`: The 3D scene, in WebGL2 without a library. `layouts.js` decides where every plugin goes, `space.js` makes the galaxy's stars and arms, `renderer.js` draws, `stage.js` handles the camera, pointer and motion.
- `/js/core`: Catalogue loading and search, Discord Markdown, Luau highlighting and DOM helpers.
- `/js/maker`: The plugin maker. `plugin-file.js` converts between plugin files and the form.
- `/js/home.js`, `/js/authors.js`, `/js/docs.js`, `/js/plugin-dialog.js`: Page controllers and the plugin window.
- `/assets`: Icons and videos.
- `/data`: JSON databases (plugins.json, api.json).
- `/loader.lua`: The in-game store. Installs, replaces and removes plugins, and starts Infinite Yield when needed.
- `/lua`: `pluginsetup.lua` adds the store to Infinite Yield as `;iystore`. `pluginmaker.lua` is an in-game plugin maker.
- `/oldloader.lua`: The previous in-game store, kept for reference.
- `/404.html`: Makes missing files answer with a real 404, so scripts never save a web page as a plugin.
- `/plugins`: Raw plugin files.

To run it locally, serve the folder, for example with `python -m http.server`, and open the address it prints.

---
*Disclaimer: This is a community project and is not affiliated with Infinite Yield*
---
*NOTE: THIS HAS BEEN MADE USING GEMINI AND CLAUDE. This is 80-85% VIBECODED.*
---
this readme file has been generated using gemini.
