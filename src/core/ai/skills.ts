import campaignWeaver from "../../../skills/campaign-weaver/SKILL.md?raw";
import tableNarrator from "../../../skills/table-narrator/SKILL.md?raw";

/**
 * Skill texts bundled into the browser build (Vite `?raw` imports). The server reads the
 * same files from disk, and Claude Code / claude.ai can install the folders directly, so
 * the skills/ directory is the single source of truth for every prompt Questloom sends.
 */
export const SKILLS = { campaignWeaver, tableNarrator };
