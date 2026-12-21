create table time_correction_traces (
    id varchar(36) not null primary key,
    user_id bigint not null,
    company_id bigint null,
    anchor_request_id bigint not null,
    work_date date not null,
    approved_at datetime(6) not null,
    before_worked_minutes int null,
    after_worked_minutes int null,
    before_break_minutes int null,
    after_break_minutes int null,
    before_expected_minutes int null,
    after_expected_minutes int null,
    balance_minutes_delta int null,
    reason varchar(64) null,
    index idx_correction_trace_user_date (user_id, work_date),
    index idx_correction_trace_company_date (company_id, work_date, id),
    constraint fk_correction_trace_user foreign key (user_id) references users (id) on delete cascade
);

create table time_correction_trace_before_punches (
    trace_id varchar(36) not null,
    punch_position int not null,
    entry_id bigint null,
    entry_timestamp datetime(6) not null,
    punch_type enum ('ENDE','START') not null,
    primary key (trace_id, punch_position),
    constraint fk_correction_trace_before foreign key (trace_id) references time_correction_traces (id) on delete cascade
);

create table time_correction_trace_after_punches (
    trace_id varchar(36) not null,
    punch_position int not null,
    entry_id bigint null,
    entry_timestamp datetime(6) not null,
    punch_type enum ('ENDE','START') not null,
    primary key (trace_id, punch_position),
    constraint fk_correction_trace_after foreign key (trace_id) references time_correction_traces (id) on delete cascade
);

alter table correction_requests add column trace_id varchar(36) null;
alter table correction_requests add constraint fk_correction_request_trace
    foreign key (trace_id) references time_correction_traces (id) on delete set null;
