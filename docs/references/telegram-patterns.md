# Telegram Bot Patterns & UX Guidelines

> **Attribution:** Adapted from patterns and best practices in [`serejaris/telegram-skills`](https://github.com/serejaris/telegram-skills).

## Applied Standards in TechMarket

1. **Always Acknowledge Callback Queries:**
   - Call `answerCallbackQuery` promptly on every `callback_query` (even invalid or stale ones) to prevent the Telegram client loading spinner from hanging.
   - Use `show_alert: true` for critical state conflicts (e.g., already-reviewed orders).

2. **Safe HTML Formatting:**
   - Prefer `parse_mode: 'HTML'` over `MarkdownV2` for dynamic user/product content, escaping `&`, `<`, `>`, and `"` via `escapeHtml()`.

3. **Graceful Update Parsing & Validation:**
   - Validate `callback_data` formats strictly (`cat:<int>`, `plan:<int>`, `order:<int>`, `approve:<int>`, `reject:<int>`).
   - Ignore non-private messages outside admin group callbacks so group chatter never triggers store prompts.
   - Handle `message.photo` by selecting the highest-resolution `PhotoSize` (`photo[photo.length - 1]`).

4. **Idempotent & Race-Safe Inline Actions:**
   - Remove inline action buttons (`reply_markup: { inline_keyboard: [] }`) immediately after an order is approved or rejected.
   - Back every state transition with an atomic conditional `UPDATE ... WHERE id = ? AND status = ?` in D1.
