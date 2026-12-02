# Caption boxes in OBS: setup guide

This puts WCTC's live StreamText captions on your OBS canvas as **caption boxes**: boxes you place, size and style like text frames in a layout program. A **Captions** dock in OBS holds all the styling controls.

Works with OBS 33 on macOS. Allow about 15 minutes the first time.

## 1. Get the files

1. Download the ZIP: **https://github.com/sweiss105/streamtext-obs/archive/refs/heads/main.zip**

   (Or, on the repository page, click the green **<> Code** button above the file list, then **Download ZIP**.)
2. Your Mac unzips it in Downloads as **`streamtext-obs-main`**. Rename the folder to **`streamtext-obs`** and move it into your **Documents** folder.

   You should end up with `~/Documents/streamtext-obs/overlay/dock.html`.

**Updating later:** download the ZIP again and replace the folder. Keep the same name and place, and your boxes and styles carry on; they're saved in your OBS scene collection, not in this folder.

## 2. Turn on OBS's WebSocket server

The dock and the caption boxes talk to OBS through it.

1. In OBS: **Tools → WebSocket Server Settings**.
2. Tick **Enable WebSocket server**. Leave the port at **4455**.
3. Click **Show Connect Info** and copy the **Server Password**. Click OK.

## 3. Add the Captions dock

1. **Docks → Custom Browser Docks…**
2. Dock Name: `Captions`
3. URL (replace `YOURNAME` with your Mac user name, the name of your home folder):

   ```
   file:///Users/YOURNAME/Documents/streamtext-obs/overlay/dock.html
   ```

4. Click Apply, then drag the dock wherever you like (it scrolls if it's short).

   **Keep the dock open** (docked, or as a tab next to another dock). OBS stops a dock's page while the dock is closed. Captions on air keep running without it, but style changes and the automatic re-wrap after resizing only happen while the dock is open.
5. **If macOS asks whether OBS may access files in your Documents folder, click Allow.** Without it the dock and the boxes stay blank. (If you said no earlier: System Settings → Privacy & Security → Files and Folders → OBS → turn on Documents, then restart OBS.)

## 4. Connect and add a caption box

1. In the dock, paste the password into **WebSocket password** and click **Connect**. The top line turns green: "Connected to OBS 33.0.3." The dock remembers this and connects by itself from now on.
2. Pick the scene you want the captions in (in Studio Mode, the Preview side), then click **Add caption box**. A box called **Captions** is added to that scene, 1920 × 200, at the top of the canvas.

   To add one by hand instead: **+ → Browser**, tick **Local file**, choose `Documents/streamtext-obs/overlay/captions.html`, width 1920, height 200. The dock finds it within a moment (or click **Refresh**).

Nothing shows in the box until captions are coming in; see step 6 to try it out right away.

## 5. Place, size and style it

- **Select the box on the canvas** and the dock switches to it. You can also pick it from the dock's **Caption box** menu, which lists each box with the scenes it's in.
- **Drag it into place.** For a lower third, drag it to the bottom of the canvas.
- **Resize it with the handles.** For a moment the text looks stretched; about half a second after you let go, the box takes the new size for real and the text re-wraps. The box shows as many whole lines as fit in its height.
- **Style it in the dock:**
  - **Text:** font, size, colour, bold.
  - **Outline:** width (0 turns it off) and colour.
  - **Shadow:** on/off, colour, blur, and how far right and down.
  - **Background:** on/off, colour, opacity, rounded corners.
  - **Layout:** padding, line spacing, alignment.

  Changes show on the box immediately and are saved with the box.
- **Copy a style:** with a box selected, choose another box under **Copy style** and click **Copy**. It copies the look only; the box's event name stays as it is.

## 6. Before a show

- **Event name:** under **Captions** (with **Live StreamText** selected), check the **Event name** is the StreamText event the captioner is using (usually `WCTC`), then press Return.
- **Set up before the captioner starts:** the captioner often opens the event only about 15 minutes before the show. Until then, flip the switch at the top of the dock's **Captions** section to **Sample text**: the box rolls sample WCTC captions, so you can place, size and style it. **Use for every box** puts all your boxes on sample text (or back on live) at once. While a box is on sample text, the dock shows **SAMPLE TEXT** next to its name and an amber "not live" warning. Tick **Pretend the event is closed** to see what happens between sessions (the box fades out).
- **Before you go live, flip back to Live StreamText** (and click **Use for every box** if you switched them all).
- The dot under the box menu tells you what the selected box is doing:
  - **Green:** live, captions are coming in.
  - **Amber:** waiting for captions, or StreamText is briefly unavailable (it keeps retrying).
  - **Grey:** the event isn't active yet. The box stays hidden and appears by itself when the captioner starts.
  - **Red:** the box isn't reporting, or can't reach StreamText. See Troubleshooting.

## 7. Ways to lay out your scenes

All three work; use whichever suits the show.

| Layout | How | Good to know |
|---|---|---|
| **A box per scene** | Click **Add caption box** in each scene. | Each box has its own size and style. Use **Copy style** to make them match. |
| **One box in several scenes** | Add the box once, then in other scenes **+ → Add Existing → Captions**. | It's one source, so it has **one size everywhere**: resizing it in one scene resizes it in all of them (the dock reminds you: "Used in N scenes"). For a different size in one scene, use a separate box instead. |
| **A Captions scene inside other scenes** | Make a scene called e.g. **Captions** with a box in it, then add that scene to your other scenes (**+ → Scene**). | Clicking the nested scene still selects its box in the dock. **To re-wrap the text, resize the box inside the Captions scene** itself, not the nested scene. |

## 8. Troubleshooting

- **The captions froze, then disappeared.** The box keeps the last captions on screen through short network or StreamText problems, and hides them if the problem lasts more than 10 seconds. They come back by themselves when the feed does.
- **The box is blank.** Usually normal: nothing shows until the captioner starts writing in the event. Check the dot in the dock. Grey means the event isn't active yet; to check the box works at all, flip the switch to **Sample text** for a moment.
- **The dock says "Wrong password".** Open **OBS connection** at the top of the dock, paste the password from **Tools → WebSocket Server Settings → Show Connect Info**, and click Connect.
- **The dock says "Can't reach OBS".** The WebSocket server is off: see step 2.
- **The dot is red, "Box not connected".** The box isn't talking to the dock. Check that the box is in a scene and its eye icon is on; then right-click the box → **Properties** and click **Refresh cache of current page**. Captions on screen keep running even when this happens; only style changes wait until it reconnects.
- **I resized the box and the text is squashed.** The Captions dock must be open for re-wrapping (OBS pauses closed docks); open it and nudge a handle. Re-wrapping also only works on the box itself. If the box is inside a nested scene, resize it inside that scene. Also check **Re-wrap text after resizing on the canvas** is ticked in the dock.
- **Testing on a computer without OBS or StreamText.** In Terminal, in the `streamtext-obs` folder, run `npm run mock` (needs Node.js). It prints a **Caption box** address; open it in Chrome or Safari to see a box with practice captions (the `&debug=1` at the end shows a small status badge). The mock can also pretend the event closed: open the **Close event** address it prints.

**Good to know:** each caption source stores the OBS WebSocket password in its **Custom CSS** (a line starting `/*sto*/`), so the box can find OBS by itself. That means the password is saved inside your OBS scene collection. Don't edit or delete that line; the dock rewrites it if it's wrong or missing.
