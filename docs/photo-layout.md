# Photo-estimated editable room

The existing room canvas now accepts the user's reviewed furniture inventory. New Gemini analyses estimate each item's existing top-down footprint across the selected photos. The user confirms the room dimensions and doorway clearance, optionally corrects/measures furniture sizes, and explicitly builds an editable starting layout.

## Try it locally

1. Restart `npm run dev`, then refresh a normal Chrome or Edge window at `http://localhost:8080`. Restarting clears process-local Photos sessions, so reconnect/select photos as needed.
2. Select photos of the same rectangular room from complementary viewpoints and record a fresh voice brief. Run **Analyze room** again: older completed analyses do not contain photo positions.
3. Review the detected inventory. Remove duplicates, add missed furniture and correct names. Enter the room width/depth in meters, using the same top-down orientation as the intended plan.
4. Enter the actual doorway clearance rectangle using coordinates from the room's top-left corner. The initial doorway numbers are placeholders. Confirm the room and doorway measurements.
5. Furniture width/depth are estimated by scaling its normalized footprint to the room. Enter measured sizes when available and select **I measured this furniture**. Sizes left unconfirmed are explicitly labeled estimates.
6. Click **Build editable layout**. The canvas replaces the example room with this inventory and room geometry. Items without a usable photo placement receive placeholder positions in available space, with an explicit count/message.
7. Drag items, use arrow keys or movement buttons, resize footprints and rotate by 90 degrees. **Starting estimate** provides a read-only baseline; **Your layout** holds the edits. **Reset layout** restores that baseline.
8. **Save layout** keeps a snapshot in the current tab, including doorway geometry and starting comparison. It does not survive refresh/sign-out. Persistent **Save project** still requires the separate Firestore implementation; those real routes continue to return 501.

Changing the reviewed inventory or geometry does not silently replace existing canvas edits. A stale-review notice appears, and updating/rebuilding the canvas requires explicit confirmation. Changing room dimensions in the editor updates the review and invalidates its confirmation. Reconfirm before rebuilding. Changing canvas furniture sizes/positions affects the editable items; the starting inventory/analysis remains a separate provenance snapshot.

## Estimate boundary

This is a provisional rectangular 2D model, not a measured floor-plan reconstruction. Gemini is instructed to merge photo viewpoints into one top-down frame, represent ambiguous placement as null, and describe uncertainties. The model estimates the arrangement visible in the photos rather than implementing requested rearrangements from the voice brief. The later ADK planning workflow remains separate.

The renderer adds no sample rug, plant, window or fixed example door to a user-built layout. It draws only reviewed furniture, room bounds and the user-confirmed doorway clearance rectangle. Windows and nonrectangular room outlines are not modeled in this implementation. Fit and walking clearances must be checked in the real room.

All retained inventory entries keep their IDs. Oversized furniture is not shrunk to manufacture fit; overlaps, bounds and doorway conflicts are shown as warnings. Missing/uncertain placement receives a deterministic fallback and remains editable. Rotated model footprints are converted to the editor's unrotated dimensions exactly once, including in non-square rooms.

## Analysis and proposed project data

`photo.furniture[].placement` is null or `{x,y,width,depth,angle}`. Coordinates and final rotated footprint extents are fractions of the room axes; x/y start at the top-left, x grows rightward and y downward. Width/depth must be positive, the footprint must stay within the unit rectangle, and angle must be 0 or 90. Old analysis records may omit the field. The provider receives the compact generation schema; independent server validation enforces ranges, source references and identity uniqueness.

Reviewed inventory may also contain `dimensions: {width,depth,confirmed}` in meters. The current `items` array is the user's editable layout. Optional project `layout` metadata is `{source: 'photo-estimate', analysisId, door, startingRoom, startingItems, photoPlacementCount, estimatedSizeCount}`. The client derives a review signature to flag unapplied review changes. The pending Firestore implementation must persist this metadata alongside the existing owned project and reviewed analysis; it must independently validate ownership and schemas. Canvas edits and starting geometry must not be conflated by the future planner.

## Verification

- `npm run check`: production build, 23 backend tests and 10 geometry/API-boundary tests.
- `node frontend/test/sprint2-smoke.mjs`: isolated browser fixtures verify inventory replacement, confirmed sizes, non-square scaling, custom doorway, dragging, rotation, resizing, starting comparison, review invalidation/rebuild confirmation, tab snapshots, proposed project round trips, mobile width, and account clearing. The fixture project API is not evidence of real Firestore persistence.
- Chrome 156 passed the full fixture flow without page errors. The additional WebKit run could not launch because its Playwright executable was not installed; Safari/WebKit acceptance is not claimed. Set `ROOMWISE_TEST_ENGINE=chrome` for the installed Chrome-only check.
- A live Gemini call with the repository's public sample-room image and a generated two-second tone returned five furniture entries with five validated photo placements. This checks provider/schema integration, not recognition quality for private photos or actual voice transcription. No private user media was submitted by the diagnostic.
