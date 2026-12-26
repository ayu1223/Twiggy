# Study these
- core.js `why`: allergen and diet check, used by search, menu, add and preview/place.
- core.js `preview`/`place`: why a changed cart, reused or expired id fails.
- server.js: bearer auth, one MCP server per request (stateless).
- agent.js: `constraints` reads limits from text; `YES` gate; 8-step cap.
Questions: Why not trust the prompt? What happens on two place_order calls? Where does `constraints` fail? (unusual phrasing; profile allergens still apply)
Write your own note on one eval failure and your fix.
