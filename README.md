# Mods

A Claude Code plugin that adds one **Mods** window (`/mods`) with a page per mod. Each mod also has its own slash command.

| Mod | Command | What it does |
| --- | --- | --- |
| Caffeinator | `/caffeinate [on\|off\|<n>h\|idle\|chats\|display\|lid\|lowpower]` | Keeps your Mac awake while Claude works: for a while, until you're idle, or until every chat finishes. macOS only. |
| Model router | `/router [on\|off\|1-5\|auto\|haiku\|sonnet\|opus\|escalate]` | Picks the model and effort for each message. Haiku makes the pick, and picks again when the work moves to a new phase. Steps up after repeated failures. |
| Usage target | `/usage-target [5h\|week] [50-90\|off]` | Warns you as you near a share of your 5-hour or weekly limit, and tells Claude how to pace itself. While you're ahead of pace, it can make the router pick one level leaner. |
| Chat link | `/link`, `/links` | Links chats (desktop, terminal, Remote Control, cloud) so they pass final replies and/or your messages to each other, with hop and relay limits. |
| Refine | `/refine [prompt]` | Haiku (or Sonnet) rewrites your prompt and puts the result in the prompt box for you to review and send. With no text, it refines the draft already in the box. |
| Efficient mode | `/efficient [on\|off]` | Tells Claude to work leaner (search before reading, batch calls, no repeats, short replies) without lowering model, effort or verification. |

Open a page directly with `/mods <page>` (`general`, `caffeinator`, `router`, `usage`, `chatlink`, `refine`, `efficient`). Run `/mods` again to close the window.

## Install

```
/plugin install mods --marketplace ndinisio/claude-mods
```

This needs a Claude Code version with mods (function hooks). It was built and tested on 2.1.351. To develop it, run `claude --plugin-dir /path/to/claude-mods`.

## Develop

```
claude plugin validate .   # manifest, hooks and state contract
claude plugin test .       # tests/*.test.tsx
```

## Notes and limits

- Caffeinator runs `bin/caffeinator.sh` (`caffeinate`, `pmset`, `osascript`). Lid-closed and low-power modes ask once for your admin password. It turns itself off in cloud chats and on Windows and Linux.
- Refine and the router's judge make small calls through your own Claude Code session. No API key or paid service is needed.
- Refine fills the prompt box where the surface has one. Where it doesn't (for example headless use, or while a dialog is open), the rewrite is printed for you to copy.
- If the API answers with a different model from the one the router asked for, the router turns itself off and tells you to run `/model`.
