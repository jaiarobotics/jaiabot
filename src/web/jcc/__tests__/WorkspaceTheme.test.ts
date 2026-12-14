/** @jest-environment-options {"customExportConditions":["node"]} */
import path from "node:path";
import less from "less";

test.each([
    "Workspace",
    "Planner",
    "MapWorkspace",
    "DataWorkspace",
    "OffloadWorkspace",
    "MissionCommandButton",
])("%s uses the shared accent and focus colors", async (sheet) => {
    const { css } = await less.render(`@import "${sheet}.less";`, {
        paths: [path.resolve(__dirname, "..")],
        modifyVars: { accent: "#ab349c", focus: "#17c28a" },
    });
    expect(css).toContain("#ab349c");
    expect(css).toContain("#17c28a");
});
