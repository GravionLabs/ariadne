---
title: Ariadne
template: splash
head:
  - tag: title
    content: Ariadne
vpHero:
  name: Ariadne
  text: Diagrams for MassTransit sagas
  tagline: Build a saga as a picture, keep it in git as a small YAML file, and read it side by side with the code.
  backdrop: true
  frame: true
hero:
  actions:
    - text: Try the editor
      link: /app/
      variant: primary
    - text: Read the guide
      link: /guide
      variant: secondary
features:
  - title: Draw a saga
    details: States, transitions, events, activities, requests, timeouts and joins, the way MassTransit state machines are written. The layout is automatic.
    link: /guide/modelling
  - title: Walk through it
    details: Step through the saga event by event, see what each state sends and publishes, and copy the path for a review.
    link: /guide/reading#walkthrough-step-through-the-saga
  - title: See what an instance did
    details: Paste the events a saga instance received and see its path on the diagram and as a timeline, with where it is stuck.
    link: /guide/reading#path-what-a-saga-instance-really-did
  - title: Messages and problems
    details: Every command and event and who uses it, plus checks for unreachable states, dead ends and naming, also in CI.
    link: /guide/reading#messages-the-commands-and-events-of-the-saga
  - title: Import and generate C#
    details: Read a state machine from C# into a diagram, write C# from a diagram, and check that the two still agree.
    link: /guide/import-and-generate
  - title: Plain files, many exports
    details: A diagram is a small YAML file that diffs and reviews like code. Export SVG, PNG, Mermaid or Markdown. Nothing leaves your machine.
    link: /guide/exports
  - title: Web app, VS Code and viewer
    details: The same editor in the browser and next to the code in VS Code, and a viewer to show a saga and an instance's path in your own app.
    link: /guide/viewer
  - title: Command line and agents
    details: lint, export, import, generate and diff from the ariadne command, in a pipeline or through a skill for coding agents.
    link: /guide/agents
---

## Install

- **VS Code extension:** install
  [Ariadne from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=gravionlabs.ariadne-vscode),
  or run `code --install-extension gravionlabs.ariadne-vscode`. [Ariadne in VS Code](guide/vscode.md#install)
- **Command line** (Node 22 or later):
  `npm install -g https://github.com/GravionLabs/ariadne/releases/latest/download/ariadne-cli.tgz`.
  [The CLI and the agent skill](guide/agents.md#install)
- **Container:** `docker run -p 8080:8080 ghcr.io/gravionlabs/ariadne:latest`, then open
  <http://localhost:8080>. [Self-hosting](self-hosting.md)
