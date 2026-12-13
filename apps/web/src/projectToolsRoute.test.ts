import { describe, expect, it } from "vite-plus/test";
import { projectToolsRef, projectToolsSearch } from "./projectToolsRoute";

describe("project tools route", () => {
  it("retains device identity for projects with the same project id", () => {
    const mac = projectToolsRef(projectToolsSearch({ environmentId: "mac", projectId: "same" }));
    const windows = projectToolsRef(
      projectToolsSearch({ environmentId: "windows", projectId: "same" }),
    );
    expect(mac).toEqual({ environmentId: "mac", projectId: "same" });
    expect(windows).toEqual({ environmentId: "windows", projectId: "same" });
  });
  it("opens the central library on the current device without selecting a project", () => {
    const search = projectToolsSearch({ environmentId: "windows" });
    expect(search.environmentId).toBe("windows");
    expect(projectToolsRef(search)).toBeNull();
  });
  it("requires both parts before opening a project", () => {
    expect(projectToolsRef(projectToolsSearch({ projectId: "same" }))).toBeNull();
    expect(
      projectToolsRef(projectToolsSearch({ environmentId: "mac", projectId: " " })),
    ).toBeNull();
    expect(projectToolsRef(projectToolsSearch({ environmentId: "mac", projectId: 7 }))).toBeNull();
  });
});
