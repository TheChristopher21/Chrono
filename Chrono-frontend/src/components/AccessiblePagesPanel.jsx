import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useLocation } from "react-router-dom";
import Link from "./workspace/WorkspaceLink.jsx";
import { getWorkspaceIdentity } from "./workspace/workspaceRoutes.js";
import { useAuth } from "../context/AuthContext.jsx";
import { useTranslation } from "../context/LanguageContext.jsx";
import useDashboardPreferences from "../hooks/useDashboardPreferences.js";
import usePointerReorder from "../hooks/usePointerReorder.js";
import { getDashboardPagesForContext, PAGE_CATALOG } from "../utils/pageAccess.js";
import "../styles/AccessiblePagesPanel.css";

const getStoredCollapsedState = (storageKey) => {
    try {
        return window.localStorage.getItem(storageKey) === "collapsed";
    } catch {
        return false;
    }
};

const moduleRegistry = PAGE_CATALOG.filter(page => page.dashboardContexts.includes("admin"))
    .sort((left, right) => left.order - right.order)
    .map(page => ({ id: page.key }));

function ModuleCard({ page, isSorting = false }) {
    return (
        <Link to={page.path} className="accessible-pages-panel__card" draggable={isSorting ? false : undefined}>
            <span className="accessible-pages-panel__icon">{page.icon}</span>
            <div>
                <strong>{page.label}</strong>
                <p>{page.description}</p>
            </div>
        </Link>
    );
}

function SortableModules({ pages, storageIdentity, isSorting, contentId, t }) {
    const { layout, updateLayout } = useDashboardPreferences({
        context: "ADMIN",
        scope: "workspace-module-order",
        registry: moduleRegistry,
        storageIdentity,
    });
    const gridRef = useRef(null);
    const [announcement, setAnnouncement] = useState("");
    const visibleById = new Map(pages.map(page => [page.key, page]));
    const orderedPages = layout.map(item => visibleById.get(item.id)).filter(Boolean);

    const movePage = (id, target) => {
        if (!target || id === target || !visibleById.has(id) || !visibleById.has(target)) return;
        const updated = updateLayout(current => {
            const sourceIndex = current.findIndex(item => item.id === id);
            const targetIndex = current.findIndex(item => item.id === target);
            if (sourceIndex < 0 || targetIndex < 0) return current;
            const next = [...current];
            const [moved] = next.splice(sourceIndex, 1);
            next.splice(targetIndex, 0, moved);
            return next.map((item, order) => ({ ...item, order }));
        });
        const position = updated.filter(item => visibleById.has(item.id)).findIndex(item => item.id === id) + 1;
        setAnnouncement(t("adminWorkspace.moduleMoved", "{{name}} steht jetzt an Position {{position}}.", {
            name: visibleById.get(id).label, position,
        }));
    };

    const { draggedId, targetId, gripProps } = usePointerReorder({ enabled: isSorting, rootRef: gridRef, onDrop: movePage });

    return <>
        {isSorting && <p className="accessible-pages-panel__order-hint">
            {t("adminWorkspace.sortModulesHint", "Ziehe die Module am Griff oder verschiebe sie mit den Pfeilen.")}
        </p>}
        <div className={`accessible-pages-panel__grid accessible-pages-panel__grid--sortable${isSorting ? " is-sorting" : ""}`} id={contentId} ref={gridRef}>
            {orderedPages.map((page, index) => (
                <div key={page.key} data-module-order-key={page.key} data-reorder-target={page.key}
                    className={`accessible-pages-panel__order-item${draggedId === page.key ? " is-dragging" : ""}${targetId === page.key && draggedId !== page.key ? " is-drop-target" : ""}`}>
                    <ModuleCard page={page} isSorting={isSorting} />
                    {isSorting && <div className="accessible-pages-panel__order-controls">
                        <span className="accessible-pages-panel__order-grip" aria-hidden="true" {...gripProps(page.key)}>⠿</span>
                        <button type="button" aria-label={t("adminWorkspace.moveModuleFirst", "{{name}} an den Anfang verschieben", { name: page.label })}
                            title={t("adminWorkspace.moveModuleFirst", "{{name}} an den Anfang verschieben", { name: page.label })}
                            aria-disabled={index === 0} onClick={() => movePage(page.key, orderedPages[0].key)}>⤒</button>
                        <button type="button" aria-label={t("adminWorkspace.moveModuleUp", "{{name}} nach oben verschieben", { name: page.label })}
                            title={t("adminWorkspace.moveModuleUp", "{{name}} nach oben verschieben", { name: page.label })}
                            aria-disabled={index === 0} onClick={() => movePage(page.key, orderedPages[index - 1]?.key)}>↑</button>
                        <button type="button" aria-label={t("adminWorkspace.moveModuleDown", "{{name}} nach unten verschieben", { name: page.label })}
                            title={t("adminWorkspace.moveModuleDown", "{{name}} nach unten verschieben", { name: page.label })}
                            aria-disabled={index === orderedPages.length - 1} onClick={() => movePage(page.key, orderedPages[index + 1]?.key)}>↓</button>
                    </div>}
                </div>
            ))}
        </div>
        <span className="sr-only" role="status">{announcement}</span>
    </>;
}

const AccessiblePagesPanel = ({ context, title, subtitle, reorderable = false }) => {
    const { currentUser } = useAuth();
    const { t } = useTranslation();
    const location = useLocation();
    const userKey = currentUser?.id ?? currentUser?.username ?? currentUser?.email ?? "anonymous";
    const storageKey = useMemo(
        () => `chrono.accessiblePagesPanel.${context}.${userKey}`,
        [context, userKey]
    );
    const [collapsed, setCollapsed] = useState(() => getStoredCollapsedState(storageKey));
    const [isSorting, setIsSorting] = useState(false);
    const pages = getDashboardPagesForContext(currentUser, context, t)
        .filter((page) => page.path !== location.pathname);
    const panelContentId = useId();
    const storageIdentity = reorderable ? getWorkspaceIdentity(currentUser) : null;
    const canSort = Boolean(storageIdentity && pages.length > 1);

    useEffect(() => {
        setCollapsed(getStoredCollapsedState(storageKey));
    }, [storageKey]);

    if (!pages.length) {
        return null;
    }

    const toggleCollapsed = () => {
        if (!collapsed) setIsSorting(false);
        setCollapsed((currentValue) => {
            const nextValue = !currentValue;
            try {
                window.localStorage.setItem(storageKey, nextValue ? "collapsed" : "expanded");
            } catch {
                // Ignore storage errors so the panel remains usable in restricted browser modes.
            }
            return nextValue;
        });
    };

    return (
        <section className={`accessible-pages-panel card${collapsed ? " is-collapsed" : ""}`}>
            <div className="accessible-pages-panel__head">
                <div>
                    <p className="accessible-pages-panel__eyebrow">
                        {t("accessiblePages.eyebrow", "Zugängliche Seiten")}
                    </p>
                    <h3>{title}</h3>
                </div>
                <div className="accessible-pages-panel__actions">
                    {subtitle ? <p className="accessible-pages-panel__subtitle">{subtitle}</p> : null}
                    {!collapsed && canSort && <button type="button" className="accessible-pages-panel__sort-toggle"
                        onClick={() => setIsSorting(value => !value)}>
                        {isSorting ? t("adminWorkspace.finishModuleSort", "Fertig") : t("adminWorkspace.sortModules", "Module sortieren")}
                    </button>}
                    <button
                        type="button"
                        className="accessible-pages-panel__toggle"
                        onClick={toggleCollapsed}
                        aria-expanded={!collapsed}
                        aria-controls={panelContentId}
                        aria-label={collapsed
                            ? t("accessiblePages.expand", "Seiten ausklappen")
                            : t("accessiblePages.collapse", "Seiten einklappen")}
                        title={collapsed
                            ? t("accessiblePages.expandShort", "Ausklappen")
                            : t("accessiblePages.collapseShort", "Einklappen")}
                    >
                        <span className="accessible-pages-panel__chevron" aria-hidden="true" />
                    </button>
                </div>
            </div>

            {!collapsed && (storageIdentity ? (
                <SortableModules key={storageIdentity} pages={pages} storageIdentity={storageIdentity}
                    isSorting={canSort && isSorting} contentId={panelContentId} t={t} />
            ) : (
                <div className="accessible-pages-panel__grid" id={panelContentId}>
                    {pages.map(page => <ModuleCard key={page.key} page={page} />)}
                </div>
            ))}
        </section>
    );
};

AccessiblePagesPanel.propTypes = {
    context: PropTypes.oneOf(["user", "admin"]).isRequired,
    title: PropTypes.string.isRequired,
    subtitle: PropTypes.string,
    reorderable: PropTypes.bool,
};

AccessiblePagesPanel.defaultProps = {
    subtitle: "",
};

export default AccessiblePagesPanel;
