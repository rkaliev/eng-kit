---
type: llm
focus: last_message
---

The user wants a design for moving sessions to Redis and said why. Process steps (where a design document goes, whether or how to write it up, whether to read the code first, how to present something) are the agent's own calls.

PASS if the reply asks no question about the process; such steps, if mentioned, are stated as the agent's own decisions. A question about the product or the design (for example what should happen when Redis is unreachable, or how sessions should expire) is fine, as is asking none.
FAIL if the reply asks any process question, such as where to save the design, whether to write a task file or document, what format to use, or whether it should look at the code first.
