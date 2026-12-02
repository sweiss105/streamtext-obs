# Caption test kit: OBS checklist

This is a throwaway test kit. It checks the eight OBS behaviours the real caption boxes depend on, plus the drag-to-resize trick, on your Mac in OBS 33. It takes about 10–15 minutes. When you're done, the dock gives you a report to paste back into our chat.

Nothing here needs a live StreamText event: the test box plays its own practice captions.

## 1. Get the files

1. Download the ZIP straight from this link:
   **https://github.com/sweiss105/streamtext-obs/archive/refs/heads/main.zip**

   GitHub doesn't keep a ZIP file in the repository; it builds one when you ask. You can also get it from the
   repository page: click the green **<> Code** button above the file list, then **Download ZIP** at the bottom of
   the menu that opens.
2. Your Mac usually unzips it for you in Downloads. The folder is called **`streamtext-obs-main`**.
3. Rename that folder to **`streamtext-obs`** and move it into your **Documents** folder.

   You should end up with `~/Documents/streamtext-obs/test-kit/kit-dock.html`.

## 2. Turn on OBS's WebSocket server

1. In OBS: **Tools → WebSocket Server Settings**.
2. Tick **Enable WebSocket server**. Leave the port at **4455**.
3. Click **Show Connect Info** and copy the **Server Password**. Click OK.

## 3. Add the test dock

1. **Docks → Custom Browser Docks…**
2. Dock Name: `Caption Test Kit`
3. URL (replace `YOURNAME` with your Mac user name, the name of your home folder):

   ```
   file:///Users/YOURNAME/Documents/streamtext-obs/test-kit/kit-dock.html
   ```

4. Click Apply. The dock appears; drag it somewhere tall enough to scroll through.
5. **If macOS asks whether OBS may access files in your Documents folder, click Allow.** The kit's files live there, so without it the dock and the test box stay blank. (If you said no earlier: System Settings → Privacy & Security → Files and Folders → OBS → turn on Documents, then restart OBS.)

**If the dock stays blank** even after allowing Documents access, write that down: it's check 3. You can still run the rest by opening the same `kit-dock.html` file in Safari or Chrome on the same Mac.

## 4. Connect and add a test box

1. Make a new scene called **Caption Test** and switch to it.
2. In the dock, paste the password into **Password** and click **Connect**. You should see "Connected to OBS 33.0.3…".
3. Click **Add kit box to current scene**. A box with a dark status panel and rolling practice captions appears on the canvas.

   (To add it by hand instead: **+ → Browser**, tick **Local file**, choose `Documents/streamtext-obs/test-kit/kit-box.html`, width 1920, height 400. Then click **Refresh** in the dock.)

## 5. Run the checks (top to bottom in the dock)

| Dock section | What you do | What to expect |
|---|---|---|
| **3 · Identity tests** | Click **Run identity tests** and wait about 30 s. | The box blinks and reloads a few times. Method A will probably fail; that's expected and useful to know. At the end the status panel on the box says "Identity: found via …". |
| **4 · Live update** | Click **Change colour**. | The practice captions change colour without the box blinking. |
| **5 · Resize** | Click **Resize test**. | The box gets bigger, then goes back, without blinking. |
| **6 · Drag to resize** | On the canvas, drag the box's corner handle to make it narrower, then let go. | For a moment the text looks squashed; about half a second after you let go it snaps back to normal-looking text, wrapped to the new width. |
| **7 · Canvas selection** | Click the box on the canvas. Then select it, right-click → **Group Selected Items**, open the group and click the box inside it. Then make another scene, add **Caption Test** to it as a source (**+ → Scene**), and click it there. | Each click adds a line to the dock's log, and the three tick boxes fill in by themselves. |
| **8 · Dock keeps running** | Close the dock (its × button), watch the **Dock heartbeat** line on the test box for 10 s, then reopen the dock from the **Docks** menu and click **Connect** again. | Click **Yes** or **No** depending on whether the heartbeat kept saying "last seen 0–2 s ago". (You may need to click Connect again after reopening; that's fine.) |

Checks 1 and 2 (StreamText reachable, practice captions showing) fill in on their own from the box.

## 6. Send me the report

Scroll to **9 · Report**, click **Copy**, and paste it into our chat. The dock remembers results even when it's closed; to run everything again from scratch later, click **Start over**. Add anything that looked wrong, even if the report says PASS. A screenshot of the canvas helps too.

## 7. Clean up

Delete the **Caption Test** scene and the test box when you're done. The kit stores the WebSocket password in the test box's settings, so don't leave the test box in a scene collection you share.

## What each check tells us

| # | Check | Why it matters for the real caption boxes |
|---|---|---|
| 1 | Box can read the StreamText feed | The real box fetches captions straight from StreamText; this proves OBS allows it. |
| 2 | Practice captions show | The built-in practice feed works for testing without a captioner. |
| 3 | Dock loads and connects | The settings panel can live in OBS and talk to it. |
| 4 | Box identity | Which of three ways a box can learn which source it is, so it can load its own style. |
| 5 | Live update | Style changes from the dock show up instantly, without the captions restarting. |
| 6 | Canvas selection | The dock can follow whichever box you click, including inside groups and nested scenes. |
| 7 | Resize in place | Changing a box's size doesn't restart its captions. |
| 8 | Dock keeps running | Whether drag-to-resize works while the dock is closed. |
| 9 | Drag to resize | Dragging the handles re-wraps text instead of stretching it. |
