# codello-plugin

Rules for agents editing this plugin's skills and commands.

- **Check every claim about the CLI against the `main` branch of [codetogo](https://github.com/masonsystems/codetogo).** Before a skill says what a codello command prints, accepts, or does, read the codetogo source and cite its file:line in the PR body. When the codetogo PR it depends on changes, re-check the cited lines before merging.
- **Read the whole skill before adding a rule.** Read the skill and the SessionStart hook text it interacts with (`plugin/scripts/session-start.sh`), and say in the PR body which existing sentence the new rule overrides or agrees with. Delete the sentence it replaces.
- **Leave the plugin version alone.** [Changing the plugin](README.md#changing-the-plugin) explains how the version is set after merge.
