"""Static guards for the native mod, without a Claude Code runtime."""

import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]


class ModStaticTests(unittest.TestCase):
    def read_text(self, relative):
        path = ROOT / relative
        self.assertTrue(path.is_file(), f"{relative}: file is missing")
        return path.read_text(encoding="utf-8")

    def read_json(self, relative):
        text = self.read_text(relative)
        try:
            return json.loads(text)
        except json.JSONDecodeError as error:
            self.fail(f"{relative}: invalid JSON: {error}")

    def hook_sources(self):
        paths = sorted(
            list((ROOT / "hooks").glob("*.ts"))
            + list((ROOT / "hooks").glob("*.tsx"))
        )
        self.assertTrue(paths, "hooks/: no TypeScript modules found")
        return [(path.relative_to(ROOT).as_posix(),
                 self.read_text(path.relative_to(ROOT))) for path in paths]

    def test_plugin_json_parses(self):
        self.read_json(".claude-plugin/plugin.json")

    def test_marketplace_json_parses(self):
        self.read_json(".claude-plugin/marketplace.json")

    def test_plugin_name(self):
        plugin = self.read_json(".claude-plugin/plugin.json")
        self.assertEqual(
            plugin.get("name"), "mission-control",
            ".claude-plugin/plugin.json: expected name mission-control",
        )

    def test_plugin_name_has_no_claude_prefix(self):
        plugin = self.read_json(".claude-plugin/plugin.json")
        name = plugin.get("name")
        self.assertIsInstance(
            name, str, ".claude-plugin/plugin.json: name must be a string",
        )
        self.assertFalse(
            name.startswith("claude-"),
            ".claude-plugin/plugin.json: name must not start with claude-",
        )

    def test_plugin_version_matches_version_file(self):
        plugin = self.read_json(".claude-plugin/plugin.json")
        self.assertEqual(
            plugin.get("version"), self.read_text("VERSION").strip(),
            ".claude-plugin/plugin.json: version differs from VERSION",
        )

    def test_plugin_types_file_exists(self):
        plugin = self.read_json(".claude-plugin/plugin.json")
        types = plugin.get("types")
        self.assertIsInstance(
            types, str, ".claude-plugin/plugin.json: types must be a file path",
        )
        self.assertTrue(
            (ROOT / types).is_file(),
            f".claude-plugin/plugin.json: types file {types!r} is missing",
        )

    def test_marketplace_lists_plugin_at_root(self):
        marketplace = self.read_json(".claude-plugin/marketplace.json")
        plugins = marketplace.get("plugins")
        self.assertIsInstance(
            plugins, list,
            ".claude-plugin/marketplace.json: plugins must be a list",
        )
        matches = [
            plugin for plugin in plugins
            if isinstance(plugin, dict) and plugin.get("name") == "mission-control"
        ]
        self.assertEqual(
            len(matches), 1,
            ".claude-plugin/marketplace.json: expected one mission-control entry",
        )
        self.assertEqual(
            matches[0].get("source"), "./",
            ".claude-plugin/marketplace.json: mission-control source must be ./",
        )

    def test_hooks_names_exactly_one_module(self):
        hooks = self.read_json("hooks/hooks.json")
        modules = hooks.get("modules")
        self.assertIsInstance(
            modules, list, "hooks/hooks.json: modules must be a list",
        )
        self.assertEqual(
            len(modules), 1, "hooks/hooks.json: expected exactly one module",
        )

    def test_hooks_module_exists(self):
        hooks = self.read_json("hooks/hooks.json")
        modules = hooks.get("modules")
        self.assertIsInstance(
            modules, list, "hooks/hooks.json: modules must be a list",
        )
        self.assertTrue(modules, "hooks/hooks.json: no module named")
        for module in modules:
            with self.subTest(module=module):
                self.assertIsInstance(
                    module, str, "hooks/hooks.json: module must be a file path",
                )
                self.assertTrue(
                    (ROOT / "hooks" / module).is_file(),
                    f"hooks/hooks.json: module {module!r} is missing",
                )

    def test_hooks_have_no_active_engine_calls(self):
        forbidden = (
            "$.model.", "$.prompt.", "$.http.", "$.process.", "$.fs.",
            "$.store.", "$.mcp.", "$.env.", "$.agent.spawn",
            "$.agent.register", "$.tool.call", "$.tool.register",
            "$.session.send", "$.session.append", "$.turn.abort", "$.config.set",
        )
        for path, source in self.hook_sources():
            for literal in forbidden:
                with self.subTest(path=path, literal=literal):
                    self.assertNotRegex(
                        source, re.escape(literal),
                        f"{path}: forbidden engine call {literal}",
                    )

    def test_hooks_have_no_dynamic_execution_or_fetch(self):
        forbidden = ("fetch(", "require(", "import(", "eval(", "new Function")
        for path, source in self.hook_sources():
            for literal in forbidden:
                with self.subTest(path=path, literal=literal):
                    self.assertNotRegex(
                        source, re.escape(literal),
                        f"{path}: forbidden execution or network text {literal}",
                    )

    def test_hooks_do_not_answer_for_engine(self):
        path = "hooks/register.tsx"
        source = self.read_text(path)
        for key in ("deny", "drop", "decision"):
            with self.subTest(key=key):
                self.assertNotRegex(
                    source, r"\b" + re.escape(key) + r"\s*:",
                    f"{path}: forbidden engine answer key {key}:",
                )

    def test_hooks_module_imports_only_claude_code_or_relative_paths(self):
        path = "hooks/register.tsx"
        source = self.read_text(path)
        # Match both imports with a from clause and side-effect imports.
        imports = re.findall(
            r"""^\s*import\s+(?:[^;]*?\bfrom\s+)?["']([^"']+)["']""",
            source, re.MULTILINE,
        )
        self.assertTrue(imports, f"{path}: no static imports found")
        for module in imports:
            with self.subTest(module=module):
                self.assertTrue(
                    module == "claude-code"
                    or module.startswith(("./", "../")),
                    f"{path}: forbidden import {module!r}",
                )

    def test_web_dashboard_files_exist(self):
        for path in (
            "server.py", "app.js", "index.html", "styles.css",
            "hook_event.py", "install_hooks.py", "START-WINDOWS.bat", "start.ps1",
        ):
            with self.subTest(path=path):
                self.assertTrue(
                    (ROOT / path).is_file(),
                    f"{path}: web dashboard file is missing",
                )


if __name__ == "__main__":
    unittest.main()
