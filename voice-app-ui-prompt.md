# Task: build the UI of a desktop voice app ("Orbit" layout)

A Discord/TeamSpeak alternative built around spatial rooms, with shared YouTube watching in each room. Do **not** copy Discord's server rail and channel list.

## Stack and scope
- React, TypeScript, Vite, Tailwind CSS, shadcn/ui, Framer Motion. Desktop shell: Wails v2 (Go).
- UI only, with mock data. Put voice, chat and room sync behind typed interfaces so a real backend can replace the mocks.
- First, verify that the YouTube IFrame player works in a packaged build, not only in the dev server. Report any failure before continuing.

## Theme: Graphite Glass (define as CSS variables)
| Token | Value |
|---|---|
| bg | #0C0D0C |
| surface | #141614 |
| raised | #1E211E |
| border | #2D322C |
| text | #E8ECE6 |
| muted | #AAB2A6 |
| accent | #B6F23A |
| on-accent | #0C0D0C |
| online / speaking | #4ADE80 |
| danger | #FF6B6B |

- Font: Inter, bundled locally. Sizes 12, 13, 14, 18.
- Radius: 12px controls, 20px panels, fully round for rooms, avatars and dock.
- Glass: `rgba(20,22,20,.62)`, `backdrop-filter: blur(20px)`, 1px border `rgba(255,255,255,.12)`.
- Background: dot grid (28px spacing, white at 9%) plus a soft lime radial glow (18%) on the left.
- Add a "Reduce effects" setting that replaces glass with solid `surface` and removes glows.

## Layout (design at 960×640, resizable)
1. **Room list** (left, 200px): search field (Ctrl K), rows with name, member count and speaking status, current room highlighted, "+ New room" at the bottom. Collapsible to icons, remembered.
2. **Map** (center): each room is a glass circle sized by member count, with member avatars inside. Current room has a lime border and glow. Pan and zoom.
3. **Side panel** (right, 240px) with tabs **Chat** and **Watch**.
4. **Voice dock** (bottom center, floating): Hold V to talk, Mute, Deafen, Share screen, Leave.

## Behavior
- Clicking a room in the list joins it and pans the map there. Dragging your avatar into a circle also joins.
- Sitting at a circle's edge lets you overhear at low volume. Show this state clearly, to you and to the room's members.
- Hovering a list row highlights its circle, and the reverse.
- Active rooms sort first; never reorder while the pointer is over the list.
- With many rooms (more than about 10), the list is the main navigation and the map must stay readable.

## Watch tab (room media "bot")
- Search YouTube or paste a link. Shared queue, shared play/pause/seek, vote skip (majority), "added by" label.
- Use the official YouTube IFrame Player API, visible and at least 200×200px. Never extract or download audio or video.
- The bot is shared room state (video ID, position, queue), not an audio stream. Each client plays locally; resync if drift exceeds 2s.
- Per-user volume; lower it automatically while someone is speaking.
- Search on submit only, not per keystroke, and cache results (the API's daily search quota is small). Keep the API key on the server.
- States to build: empty queue, loading, no results, quota reached (offer paste link), video not embeddable.

## Motion
- Speaking: green ring pulse, 1.4s loop.
- Hover: 1px lift and lime glow, 150ms.
- Join/leave: avatar spring into place, about 250ms.
- Respect `prefers-reduced-motion`.

## Accessibility
- Everything works by keyboard; dragging is never the only way.
- Visible focus rings, hit targets of at least 44px, text contrast of at least 4.5:1.
- Speaking and muted states use an icon or label as well as color.

## Deliverable
Build in this order: tokens, layout shell, room list, map, dock, chat, Watch tab. Show a screenshot after the shell and again at the end.
