package com.chrono.chrono.services;

import com.chrono.chrono.entities.Role;
import com.chrono.chrono.entities.User;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static com.chrono.chrono.services.UserPermissionService.*;

class UserPermissionServiceTest {
    private final UserPermissionService service = new UserPermissionService();

    private User user(String role, Map<String, String> permissions) {
        User user = new User();
        user.setRoles(Set.of(new Role(role)));
        user.setPagePermissions(permissions);
        return user;
    }

    @Test
    void oldAdminsInheritTheirEffectiveDashboardAccessWithoutRewritingStoredGrants() {
        for (String access : Set.of(ACCESS_NONE, ACCESS_VIEW, ACCESS_MANAGE)) {
            User admin = user("ROLE_ADMIN", Map.of(PAGE_ADMIN_DASHBOARD, access));
            assertThat(service.resolvePagePermissions(admin).get(PAGE_ADMIN_DASHBOARD_WORKSPACE)).isEqualTo(access);
            assertThat(admin.getPagePermissions()).doesNotContainKey(PAGE_ADMIN_DASHBOARD_WORKSPACE);
        }
    }

    @Test
    void explicitWorkspaceDenialLeavesTheClassicGrantIntact() {
        User admin = user("ROLE_ADMIN", Map.of(PAGE_ADMIN_DASHBOARD, ACCESS_MANAGE, PAGE_ADMIN_DASHBOARD_WORKSPACE, ACCESS_NONE));
        assertThat(service.hasPageAccess(admin, PAGE_ADMIN_DASHBOARD_WORKSPACE, ACCESS_VIEW)).isFalse();
        assertThat(service.hasPageAccess(admin, PAGE_ADMIN_DASHBOARD, ACCESS_MANAGE)).isTrue();
    }

    @Test
    void workspaceGrantCannotIncreaseSharedBackendAccess() {
        User admin = user("ROLE_ADMIN", Map.of(PAGE_ADMIN_DASHBOARD, ACCESS_VIEW, PAGE_ADMIN_DASHBOARD_WORKSPACE, ACCESS_MANAGE));
        assertThat(service.hasPageAccess(admin, PAGE_ADMIN_DASHBOARD_WORKSPACE, ACCESS_VIEW)).isTrue();
        assertThat(service.hasPageAccess(admin, PAGE_ADMIN_DASHBOARD_WORKSPACE, ACCESS_MANAGE)).isFalse();
        assertThat(service.hasPageAccess(admin, PAGE_ADMIN_DASHBOARD, ACCESS_MANAGE)).isFalse();
        assertThat(service.resolvePermissionsForPersistence(admin, admin.getPagePermissions()).get(PAGE_ADMIN_DASHBOARD_WORKSPACE)).isEqualTo(ACCESS_VIEW);
    }

    @Test
    void explicitReadOnlyWorkspaceIsPreservedAlongsideClassicManagement() {
        User admin = user("ROLE_ADMIN", Map.of(PAGE_ADMIN_DASHBOARD, ACCESS_MANAGE, PAGE_ADMIN_DASHBOARD_WORKSPACE, ACCESS_VIEW));
        assertThat(service.hasPageAccess(admin, PAGE_ADMIN_DASHBOARD_WORKSPACE, ACCESS_MANAGE)).isFalse();
        assertThat(service.hasPageAccess(admin, PAGE_ADMIN_DASHBOARD, ACCESS_MANAGE)).isTrue();
    }

    @Test
    void forgedOrdinaryAndPayrollUserGrantsDoNotExposeAdminWorkspaces() {
        for (String role : Set.of("ROLE_USER", "ROLE_PAYROLL_ADMIN")) {
            User user = user(role, Map.of(PAGE_ADMIN_DASHBOARD, ACCESS_MANAGE, PAGE_ADMIN_DASHBOARD_WORKSPACE, ACCESS_MANAGE));
            assertThat(service.resolvePagePermissions(user).get(PAGE_ADMIN_DASHBOARD_WORKSPACE)).isEqualTo(ACCESS_NONE);
        }
    }

    @Test
    void newWorkspaceKeyIsKnownAndDefaultAdminsAndSuperadminsCanUseIt() {
        assertThat(service.isKnownPageKey(PAGE_ADMIN_DASHBOARD_WORKSPACE)).isTrue();
        assertThat(service.buildDefaultPagePermissions(user("ROLE_ADMIN", Map.of())).get(PAGE_ADMIN_DASHBOARD_WORKSPACE)).isEqualTo(ACCESS_MANAGE);
        assertThat(service.hasPageAccess(user("ROLE_SUPERADMIN", Map.of(PAGE_ADMIN_DASHBOARD_WORKSPACE, ACCESS_NONE)), PAGE_ADMIN_DASHBOARD_WORKSPACE, ACCESS_MANAGE)).isTrue();
    }

    @Test
    void legacyAllNoneBackfillDetectionStillWorksWithoutTheNewKey() {
        User admin = user("ROLE_ADMIN", Map.of());
        Map<String, String> legacy = new HashMap<>(service.buildDefaultPagePermissions(admin));
        legacy.remove(PAGE_ADMIN_DASHBOARD_WORKSPACE);
        legacy.replaceAll((page, access) -> ACCESS_NONE);
        admin.setPagePermissions(legacy);
        assertThat(service.needsDefaultPagePermissionBackfill(admin)).isTrue();
        assertThat(service.resolvePagePermissions(admin).get(PAGE_ADMIN_DASHBOARD_WORKSPACE)).isEqualTo(ACCESS_MANAGE);
    }
}
