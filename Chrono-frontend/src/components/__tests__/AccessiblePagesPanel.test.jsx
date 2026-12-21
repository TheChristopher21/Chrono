/** @vitest-environment jsdom */
import React from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

import AccessiblePagesPanel from "../AccessiblePagesPanel.jsx";
import { AuthContext } from "../../context/AuthContext.jsx";
import api from "../../utils/api.js";

vi.mock("../../utils/api.js", () => ({
    default: { get: vi.fn(), put: vi.fn() },
}));

const adminUser = {
    id: 7,
    username: "admin",
    companyId: 5,
    roles: ["ROLE_ADMIN"],
    companyFeatureKeys: ["projects"],
    pagePermissions: {
        adminDashboard: "MANAGE",
        adminUsers: "MANAGE",
        adminProjects: "VIEW",
        adminTasks: "VIEW",
    },
};

const renderPanel = ({ currentUser = adminUser, reorderable = false } = {}) => render(
    <MemoryRouter initialEntries={[reorderable ? "/admin/dashboard-neu" : "/admin/dashboard"]}>
        <AuthContext.Provider value={{ currentUser }}>
            <AccessiblePagesPanel
                context="admin"
                title="Freigegebene Admin-Seiten"
                subtitle="Diese Kacheln richten sich direkt nach den vergebenen Benutzerrechten."
                reorderable={reorderable}
            />
        </AuthContext.Provider>
    </MemoryRouter>
);

const modulePaths = () => screen.getAllByRole("link")
    .map(link => link.getAttribute("href"))
    .filter(path => ["/admin/users", "/admin/projects", "/admin/tasks"].includes(path));

describe("AccessiblePagesPanel", () => {
    beforeEach(() => {
        window.localStorage.clear();
        api.get.mockReset().mockRejectedValue(new Error("Offline"));
        api.put.mockReset().mockRejectedValue(new Error("Offline"));
    });

    it("collapses the page grid and stores the state for the current user", async () => {
        const user = userEvent.setup();
        renderPanel();

        expect(screen.getByText("Benutzerverwaltung")).toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: /seiten einklappen/i }));

        expect(screen.queryByText("Benutzerverwaltung")).toBeNull();
        expect(screen.getByRole("button", { name: /seiten ausklappen/i }))
            .toHaveAttribute("aria-expanded", "false");
        expect(window.localStorage.getItem("chrono.accessiblePagesPanel.admin.7")).toBe("collapsed");
    });

    it("restores a previously collapsed panel on the next render", () => {
        window.localStorage.setItem("chrono.accessiblePagesPanel.admin.7", "collapsed");

        renderPanel();

        expect(screen.queryByText("Benutzerverwaltung")).toBeNull();
        expect(screen.getByRole("button", { name: /seiten ausklappen/i })).toBeInTheDocument();
    });

    it("moves modules with the sort controls and restores their order on reload", async () => {
        const user = userEvent.setup();
        const panel = renderPanel({ reorderable: true });

        expect(modulePaths()).toEqual(["/admin/users", "/admin/projects", "/admin/tasks"]);
        await user.click(screen.getByRole("button", { name: "Module sortieren" }));
        await user.click(screen.getByRole("button", { name: "Aufgaben nach oben verschieben" }));
        expect(modulePaths()).toEqual(["/admin/users", "/admin/tasks", "/admin/projects"]);

        await user.click(screen.getByRole("button", { name: "Projekte an den Anfang verschieben" }));
        expect(modulePaths()).toEqual(["/admin/projects", "/admin/users", "/admin/tasks"]);

        panel.unmount();
        const restored = renderPanel({ reorderable: true });
        expect(modulePaths()).toEqual(["/admin/projects", "/admin/users", "/admin/tasks"]);

        restored.unmount();
        await act(async () => {
            renderPanel({ reorderable: true, currentUser: { ...adminUser, companyId: 6 } });
        });
        expect(modulePaths()).toEqual(["/admin/users", "/admin/projects", "/admin/tasks"]);
    });

    it("does not offer module sorting on the legacy panel", () => {
        renderPanel();

        expect(modulePaths()).toEqual(["/admin/users", "/admin/projects", "/admin/tasks"]);
        expect(screen.queryByRole("button", { name: "Module sortieren" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /verschieben/i })).not.toBeInTheDocument();
        expect(api.get).not.toHaveBeenCalled();
    });
});
