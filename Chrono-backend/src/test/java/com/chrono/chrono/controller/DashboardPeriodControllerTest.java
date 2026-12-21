package com.chrono.chrono.controller;

import com.chrono.chrono.entities.*;
import com.chrono.chrono.repositories.UserRepository;
import com.chrono.chrono.security.CompanyScope;
import com.chrono.chrono.services.TimeTrackingService;
import com.chrono.chrono.services.UserPermissionService;
import org.junit.jupiter.api.*;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.context.request.*;
import java.time.LocalDate;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class DashboardPeriodControllerTest {
    UserRepository users = mock(UserRepository.class);
    UserPermissionService permissions = mock(UserPermissionService.class);
    TimeTrackingService times = mock(TimeTrackingService.class);
    AdminTimeTrackingController controller = new AdminTimeTrackingController();
    User admin = new User(), alice = new User();
    LocalDate start = LocalDate.of(2026,1,1), end = start.plusDays(6);
    @BeforeEach void setup() {
        ReflectionTestUtils.setField(controller,"userRepository",users);
        ReflectionTestUtils.setField(controller,"userPermissionService",permissions);
        ReflectionTestUtils.setField(controller,"timeTrackingService",times);
        Company company = new Company(); company.setId(10L); admin.setCompany(company); admin.setUsername("Admin");
        admin.setRoles(Set.of(new Role("ROLE_ADMIN"))); alice.setUsername("Alice");
        when(users.findByUsername("Admin")).thenReturn(Optional.of(admin));
    }
    @AfterEach void cleanup() { RequestContextHolder.resetRequestAttributes(); }

    @Test void companyAdminReadsOnlyScopedPeopleAndCanRequestOnePersonsReport() {
        when(users.findTimeOverviewUsersByCompanyIdAndDeletedFalse(10L)).thenReturn(List.of(admin,alice));
        assertThat(controller.getAdminPeriodSummaries(start,end,"Alice",()->"Admin").getStatusCode().value()).isEqualTo(200);
        verify(times).getDashboardPeriodSummaries(List.of(alice),start,end);
        verify(permissions).assertPageAccess(eq(admin),eq(UserPermissionService.PAGE_ADMIN_DASHBOARD),eq(UserPermissionService.ACCESS_VIEW),anyString());
        verify(users,never()).findTimeOverviewUsersDeletedFalse();
    }
    @Test void selectedSuperadminCompanyCannotReadAnotherCompanysPerson() {
        admin.setRoles(Set.of(new Role("ROLE_SUPERADMIN")));
        Company selected = new Company(); selected.setId(20L);
        var request = new MockHttpServletRequest(); request.setAttribute(CompanyScope.ATTRIBUTE,new CompanyScope.Selection("Admin",selected));
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        when(users.findTimeOverviewUsersByCompanyIdAndDeletedFalse(20L)).thenReturn(List.of(alice));
        assertThat(controller.getAdminPeriodSummaries(start,end,"Foreign",()->"Admin").getStatusCode().value()).isEqualTo(403);
        verifyNoInteractions(times); verify(users,never()).findTimeOverviewUsersDeletedFalse();
    }
    @Test void invalidRangeIsReportedAsBadRequest() {
        when(users.findTimeOverviewUsersByCompanyIdAndDeletedFalse(10L)).thenReturn(List.of(alice));
        when(times.getDashboardPeriodSummaries(List.of(alice),start,end)).thenThrow(new IllegalArgumentException("Invalid range"));
        assertThat(controller.getAdminPeriodSummaries(start,end,null,()->"Admin").getStatusCode().value()).isEqualTo(400);
    }
    @Test void deniedPageAccessNeverLoadsEmployeesOrHistory() {
        doThrow(new org.springframework.security.access.AccessDeniedException("Denied")).when(permissions)
                .assertPageAccess(eq(admin),eq(UserPermissionService.PAGE_ADMIN_DASHBOARD),eq(UserPermissionService.ACCESS_VIEW),anyString());
        assertThatThrownBy(()->controller.getAdminPeriodSummaries(start,end,null,()->"Admin"))
                .isInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        verifyNoInteractions(times); verify(users,never()).findTimeOverviewUsersByCompanyIdAndDeletedFalse(anyLong());
    }
}
