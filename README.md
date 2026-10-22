# Roomwise — CS651 Project 2

A photo and voice guided room planner extending the existing Project 1 React application.

## Sprint 1: October 22–25, 2026

[Sprint board](https://github.com/users/LinnKhantCho2002/projects/1) · [Sprint milestone](https://github.com/LinnKhantCho2002/CS651-Project2/milestone/1)

Goal: reuse the existing frontend, add Express and verified Google sign-in, prove explicit Google Photos selection and image retrieval, and demonstrate the integrated flow on Cloud Run.

| Owner | GitHub account | Tasks |
| --- | --- | --- |
| Sean | @sean10203040 | #9 Frontend reuse/repository structure; #2 Express and initial deployment |
| Shubham | @Decoy-Devil | #3 Firebase sign-in; #4 Backend token verification |
| Priyansh | @priyanshpatel-ux | #5 Photos OAuth/Picker; #6 Image retrieval and failure handling |
| Linn | @LinnKhantCho2002 | #7 React authentication integration; #8 Photo UI and deployed flow verification |

Each issue includes its acceptance criteria, estimate, reviewer, target date, and dependencies. Owner labels preserve the split while collaborator invitations are pending.

## Working agreement

- Workflow: Backlog → Ready → In Progress → Review → Done.
- Review pairs: Sean/Shubham and Priyansh/Linn.
- October 22: audit existing progress, confirm access/API contracts, run locally.
- October 23: demonstrate sign-in, a protected endpoint, Picker session, and deployment.
- October 24: integrate the deployed UI/API, retrieve image bytes, and check failures.
- October 25: run the two-account review, attach evidence, and record carryover.
- Link each implementation pull request to its issue. Move to Done only after review verifies acceptance criteria.
- Use the blocked label and a comment identifying the dependency when work is blocked.
- Capture issue-board screenshots over time and retain evidence for the course wiki.

## Scope and repository status

This repository is the Project 2 workspace. Project 1 remains at [CS651-Project1-Part3](https://github.com/LinnKhantCho2002/CS651-Project1-Part3).

Application source migration and setup instructions are tracked in #9; the sprint setup does not establish a working application or deployed service.

Full Gemini photo/audio analysis, ADK planning, Firestore project CRUD, and persistent plan history are planned for later sprints. Video processing, exact reconstruction from photos, 3D rendering, and product shopping are outside the proposed scope.

Never commit API credentials, OAuth tokens, service-account keys, or local environment files. No automatic deployment pipeline is part of this setup.
