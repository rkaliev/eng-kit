---
description: A design request where process questions are tempting
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite]
---

Sessions get lost when a request lands on another instance or an instance restarts. We want to move session storage to Redis. Write up a design for it that the team can review.
