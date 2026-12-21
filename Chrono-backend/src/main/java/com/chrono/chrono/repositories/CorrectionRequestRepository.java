package com.chrono.chrono.repositories;

import com.chrono.chrono.dto.CorrectionRequest;
import com.chrono.chrono.entities.User;
import com.chrono.chrono.entities.TimeTrackingEntry;
import jakarta.transaction.Transactional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.List;

public interface CorrectionRequestRepository extends JpaRepository<CorrectionRequest, Long> {
    List<CorrectionRequest> findByTargetEntryIn(List<TimeTrackingEntry> entries);
    @Query("SELECT cr FROM CorrectionRequest cr LEFT JOIN FETCH cr.targetEntry WHERE cr.approved = false AND cr.denied = false")
    List<CorrectionRequest> findAllWithOriginalTimes();

    List<CorrectionRequest> findByUser(User user);

    @Query("SELECT cr FROM CorrectionRequest cr LEFT JOIN FETCH cr.user u LEFT JOIN FETCH cr.targetEntry WHERE u.company.id = :companyId")
    List<CorrectionRequest> findAllByCompanyId(@Param("companyId") Long companyId);

    @Query("SELECT cr FROM CorrectionRequest cr LEFT JOIN FETCH cr.user u LEFT JOIN FETCH cr.targetEntry")
    List<CorrectionRequest> findAllWithDetails();
    @Query("SELECT cr FROM CorrectionRequest cr LEFT JOIN FETCH cr.user u LEFT JOIN FETCH cr.targetEntry WHERE u.username = :username ORDER BY cr.requestDate DESC")
    List<CorrectionRequest> findByUserWithDetails(@Param("username") String username);
    @Query("SELECT cr FROM CorrectionRequest cr WHERE cr.user = :user AND cr.desiredTimestamp >= :start "
            + "AND cr.desiredTimestamp < :end AND cr.approved = false AND cr.denied = false ORDER BY cr.id")
    List<CorrectionRequest> findByUserAndDesiredTimestampBetweenAndApprovedIsFalseAndDeniedIsFalse(
            @Param("user") User user, @Param("start") LocalDateTime start, @Param("end") LocalDateTime end);

    @Query("SELECT cr.id FROM CorrectionRequest cr WHERE cr.traceId = :traceId ORDER BY cr.id")
    List<Long> findIdsByTraceId(@Param("traceId") String traceId);

    List<CorrectionRequest> findByApprovedFalseAndDeniedFalse();
    @Modifying
    @Transactional
    @Query("DELETE FROM CorrectionRequest cr WHERE cr.user = :user")
    void deleteByUser(@Param("user") User user);
}
