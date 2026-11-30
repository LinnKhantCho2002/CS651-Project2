# Photo-first room analysis

On November 30, 2026, a Chrome session uploaded the repository’s sample living-room PNG through the device picker. The tester skipped the typed goal, voice memo and measurements. The updated Express app ran locally with an isolated test identity, real Vertex AI and real Firestore. Test analytics were disabled.

| Check | Observed result |
| --- | --- |
| Media analysis | One Gemini photo call completed in 11.8 seconds. The provider reported 2,534 input and 1,433 output tokens. The request used one analysis reservation. |
| Inventory | Gemini identified a green sofa, round side table, rectangular coffee table, armchair, bookshelf, desk, desk chair and floor lamp. |
| Geometry | The photo supplied a position and a four-corner outline for the sofa, coffee table and bookshelf. The editor gave the other five pieces provisional positions and used a 4.8 × 4 m draft room. These coordinates and dimensions need verification before moving furniture. |
| Editing and storage | The editor opened in 2D. The tester resized, nudged and rotated a piece, opened the 3D cutaway, saved the room, refreshed the browser and reopened the same project from My saved layouts. The test compared the reopened position with the saved response. The disposable Firestore user subtree was removed afterward. |
| Typed goal | A separate browser check replayed the recorded inventory with the goal “Leave the window accessible.” The goal survived analysis, and the room saved and reopened. |
| Deployment | The public HTTPS S3 homepage’s Plan my room action reached Cloud Run sign-in. Chrome opened the public example, moved and rotated a piece in 2D and switched to 3D. Protected projects returned 401 while signed out. |

For a recording without another model call, use **Explore the example room** on the sign-in page or reopen a room already saved under the presenter’s own account.
