package com.chrono.chrono.controller;

import com.chrono.chrono.dto.CorrectionRequest;
import com.chrono.chrono.entities.Role;
import com.chrono.chrono.entities.User;
import com.chrono.chrono.entities.VacationRequest;
import com.chrono.chrono.entities.SickLeave;
import com.chrono.chrono.repositories.UserRepository;
import com.chrono.chrono.services.CorrectionRequestService;
import com.chrono.chrono.services.UserPermissionService;
import com.chrono.chrono.services.UserService;
import com.chrono.chrono.services.VacationService;
import com.chrono.chrono.services.SickLeaveService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.time.LocalDate;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class DashboardWritePermissionMvcTest {
    private final VacationService vacations = mock(VacationService.class);
    private final CorrectionRequestService corrections = mock(CorrectionRequestService.class);
    private final UserService users = mock(UserService.class);
    private final SickLeaveService sickLeaves = mock(SickLeaveService.class);
    private final UserRepository userRepository = mock(UserRepository.class);
    private final User admin = new User();
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        admin.setUsername("admin");
        admin.setRoles(Set.of(new Role("ROLE_ADMIN")));
        when(users.getUserByUsername("admin")).thenReturn(admin);
        when(userRepository.findByUsername("admin")).thenReturn(Optional.of(admin));

        var vacationController = new VacationController();
        ReflectionTestUtils.setField(vacationController, "vacationService", vacations);
        ReflectionTestUtils.setField(vacationController, "userService", users);
        ReflectionTestUtils.setField(vacationController, "userPermissionService", new UserPermissionService());
        var correctionController = new CorrectionRequestController();
        ReflectionTestUtils.setField(correctionController, "correctionRequestService", corrections);
        ReflectionTestUtils.setField(correctionController, "userRepo", userRepository);
        ReflectionTestUtils.setField(correctionController, "userPermissionService", new UserPermissionService());
        var sickLeaveController = new SickLeaveController();
        ReflectionTestUtils.setField(sickLeaveController, "sickLeaveService", sickLeaves);
        ReflectionTestUtils.setField(sickLeaveController, "userService", users);
        ReflectionTestUtils.setField(sickLeaveController, "userPermissionService", new UserPermissionService());
        mvc = MockMvcBuilders.standaloneSetup(vacationController, correctionController, sickLeaveController).build();
    }

    private MockHttpServletRequestBuilder vacationRequest(String action) {
        return (action.equals("update")
                ? put("/api/vacation/8").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"approved\":true,\"denied\":false,\"adminNote\":\"checked\"}")
                : post("/api/vacation/" + action + "/8")).principal(() -> "admin");
    }

    @ParameterizedTest
    @ValueSource(strings = {"update", "approve", "deny"})
    void deniedVacationChangesReturn403WithoutCallingTheMutation(String action) throws Exception {
        admin.setPagePermissions(Map.of("adminDashboard", "VIEW"));
        mvc.perform(vacationRequest(action))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value("Keine Berechtigung für Änderungen im Admin-Dashboard."));
        verifyNoInteractions(vacations);
    }

    @ParameterizedTest
    @ValueSource(strings = {"update", "approve", "deny"})
    void authorizedVacationChangesStillReachTheExistingService(String action) throws Exception {
        admin.setPagePermissions(Map.of("adminDashboard", "MANAGE"));
        VacationRequest result = new VacationRequest(); result.setId(8L); result.setApproved(true);
        if (action.equals("update")) {
            when(vacations.adminUpdateVacation(eq(8L), eq("admin"), isNull(), isNull(), isNull(), isNull(), isNull(), eq(true), eq(false), eq("checked")))
                    .thenReturn(result);
        } else if (action.equals("approve")) {
            when(vacations.approveVacation(8L, "admin")).thenReturn(result);
        } else {
            when(vacations.denyVacation(8L, "admin")).thenReturn(result);
        }
        mvc.perform(vacationRequest(action)).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(8));
        if (action.equals("update")) {
            verify(vacations).adminUpdateVacation(8L, "admin", null, null, null, null, null, true, false, "checked");
        } else if (action.equals("approve")) {
            verify(vacations).approveVacation(8L, "admin");
        } else {
            verify(vacations).denyVacation(8L, "admin");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"approve", "deny"})
    void deniedCorrectionChangesReturn403WithoutCallingTheMutation(String action) throws Exception {
        admin.setPagePermissions(Map.of("adminDashboard", "VIEW"));
        mvc.perform(post("/api/correction/" + action + "/8").principal(() -> "admin"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value("Keine Berechtigung für Änderungen im Admin-Dashboard."));
        verifyNoInteractions(corrections);
    }

    @ParameterizedTest
    @ValueSource(strings = {"approve", "deny"})
    void authorizedCorrectionChangesStillReachTheExistingService(String action) throws Exception {
        admin.setPagePermissions(Map.of("adminDashboard", "MANAGE"));
        CorrectionRequest result = new CorrectionRequest(); result.setId(8L);
        if (action.equals("approve")) {
            when(corrections.approveRequest(8L, "checked", "admin")).thenReturn(result);
        } else {
            when(corrections.denyRequest(8L, "checked", "admin")).thenReturn(result);
        }
        mvc.perform(post("/api/correction/" + action + "/8").param("comment", "checked").principal(() -> "admin"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(8));
        if (action.equals("approve")) verify(corrections).approveRequest(8L, "checked", "admin");
        else verify(corrections).denyRequest(8L, "checked", "admin");
    }

    private MockHttpServletRequestBuilder sickLeaveRequest(String targetUsername) {
        return post("/api/sick-leave/report").principal(() -> "admin")
                .param("targetUsername", targetUsername).param("startDate", "2026-11-25").param("endDate", "2026-11-25");
    }

    @Test
    void personalManagementDoesNotLetAViewOnlyAdminReportSicknessForAnotherPerson() throws Exception {
        admin.setPagePermissions(Map.of("adminDashboard", "VIEW", "dashboard", "MANAGE", "personalData", "MANAGE"));
        mvc.perform(sickLeaveRequest("employee")).andExpect(status().isForbidden());
        verifyNoInteractions(sickLeaves);
    }

    @Test
    void authorizedAdminCanStillReportSicknessForAnotherPerson() throws Exception {
        admin.setPagePermissions(Map.of("adminDashboard", "MANAGE"));
        when(sickLeaves.reportSickLeave("admin", "employee", LocalDate.of(2026, 11, 25), LocalDate.of(2026, 11, 25), false, null))
                .thenReturn(new SickLeave());
        mvc.perform(sickLeaveRequest("employee")).andExpect(status().isCreated());
        verify(sickLeaves).reportSickLeave("admin", "employee", LocalDate.of(2026, 11, 25), LocalDate.of(2026, 11, 25), false, null);
    }

    @Test
    void selfReportingDoesNotRequireAdminDashboardManagement() throws Exception {
        admin.setPagePermissions(Map.of("adminDashboard", "NONE", "dashboard", "MANAGE"));
        when(sickLeaves.reportSickLeave("admin", "admin", LocalDate.of(2026, 11, 25), LocalDate.of(2026, 11, 25), false, null))
                .thenReturn(new SickLeave());
        mvc.perform(sickLeaveRequest("admin")).andExpect(status().isCreated());
        verify(sickLeaves).reportSickLeave("admin", "admin", LocalDate.of(2026, 11, 25), LocalDate.of(2026, 11, 25), false, null);
    }
}
