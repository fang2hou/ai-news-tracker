# AI News Tracker Next

Experimental restructuring of [AI News Tracker](https://github.com/fang2hou/ai-news-tracker).

Goals:

- Each news source owns its path from collection to processing in its own module.
- Delivery destinations are independent, so sources do not interfere with each other.
- Core code is separate from infrastructure, and a short startup file selects the locale and the platform.

The current tracker keeps running unchanged while this repository is brought to a working state.
