---
description: A fully specified small change
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite]
---

Rename the environment variable API_URL to ORDERS_API_URL in src/config.ts. Keep reading API_URL as a fallback that logs one console.warn deprecation message, update the env table in README.md, and add tests in src/config.test.ts for the new name, the fallback and the default. Our deploy configs are moving to service-prefixed names.
