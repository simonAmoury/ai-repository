## GitHub Spec Kit

When the user invokes a `{{invocation}}` skill{{promptAlias}} or asks to use GitHub Spec Kit for a feature, run its steps from the intended project root. Use that project's existing Spec Kit configuration, templates, and scripts when available.

On first use in a project without a `.specify` directory, initialize the shared project files before running the requested skill. Run `specify init --here --integration none --script ps --non-interactive --force` in that project root. If a requested user-level skill is missing, restore it from ai-repository with `node scripts/ai-config.js {{client}} skills` using an installed Specify CLI. Keep project-specific files and user customizations. This setup is for work on a project; questions about Spec Kit do not require initialization. If the user requests agent-dispatched CLI workflows, use the project's {{integration}} integration for those workflows.
