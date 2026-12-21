package com.chrono.chrono.repositories;

import com.chrono.chrono.entities.DailyNote;
import com.chrono.chrono.entities.User;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.Optional;
import java.util.List;

public interface DailyNoteRepository extends JpaRepository<DailyNote, Long> {
    Optional<DailyNote> findByUserAndNoteDate(User user, LocalDate noteDate);

    @Query("SELECT n FROM DailyNote n JOIN FETCH n.user WHERE n.user.id IN :userIds " +
            "AND n.noteDate BETWEEN :start AND :end")
    List<DailyNote> findDashboardNotes(@Param("userIds") List<Long> userIds,
            @Param("start") LocalDate start, @Param("end") LocalDate end);
}
