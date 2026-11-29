-- Migration 004: choir.Rehearsals.[Date] gets a time (smalldatetime, to the minute), and the table gets Cancelled.
-- Brings a database created by sql/init.sql (where [Date] is a plain date) up to date; init.sql itself is not changed.
-- Run it before deploying the new choir-api.ashx. Rehearsals that already exist keep their date with the time 00:00
-- (shown as "no time set"): enter the real start times by hand, for example
--   update choir.Rehearsals set [Date] = '2026-12-03T19:30' where [Date] = '2026-12-03'
-- Mark a rehearsal as cancelled with: update choir.Rehearsals set Cancelled = 1 where Id = ...
-- Safe to run again: every step checks what is already done. The procedures are dropped and created anew.

if object_id('choir.Rehearsals') is null
    raiserror('choir.Rehearsals does not exist: run sql/init.sql first.', 16, 1)
GO

if not exists (select 1 from sys.columns where object_id = object_id('choir.Rehearsals') and name = 'Cancelled')
    alter table choir.Rehearsals add Cancelled bit not null constraint DF_choir_Rehearsals_Cancelled default 0
GO

-- The unique index on the old date column has to go before the column can change its type.
if exists (select 1 from sys.indexes where name = 'UX_choir_Rehearsals_Date' and object_id = object_id('choir.Rehearsals'))
    drop index UX_choir_Rehearsals_Date on choir.Rehearsals
GO

if exists (select 1 from sys.columns where object_id = object_id('choir.Rehearsals') and name = 'Date' and system_type_id = type_id('date'))
    alter table choir.Rehearsals alter column [Date] smalldatetime not null
GO

if col_length('choir.Rehearsals', 'Day') is null
    alter table choir.Rehearsals add [Day] as cast([Date] as date) persisted
GO

if not exists (select 1 from sys.indexes where name = 'UX_choir_Rehearsals_Day' and object_id = object_id('choir.Rehearsals'))
    create unique index UX_choir_Rehearsals_Day on choir.Rehearsals ([Day])
GO

if object_id('choir.sp_GetDay') is not null
    drop procedure choir.sp_GetDay
GO

create procedure choir.sp_GetDay
    @Date date,
    @MemberId int = null
as
begin
    set nocount on

    select
        RehearsalId = r.Id,
        RehearsalDate = r.[Date],
        RehearsalCancelled = r.Cancelled,
        RehearsalComment = r.Comment,
        MemberId = m.Id,
        m.FirstName,
        m.LastName,
        m.Voice,
        Attended = cast(case when a.Id is null then 0 else 1 end as bit)
    from (select 1 as One) as d
        left join choir.Rehearsals as r on r.[Day] = @Date
        left join choir.Members as m on m.Id = @MemberId
        left join choir.Attendance as a on a.RehearsalId = r.Id and a.MemberId = m.Id
end
GO

if object_id('choir.sp_MarkAttendance') is not null
    drop procedure choir.sp_MarkAttendance
GO

-- Result: 0 no rehearsal on @Date, 1 marked now, 2 already marked, 3 unknown member, 4 the rehearsal is cancelled.
create procedure choir.sp_MarkAttendance
    @Date date,
    @MemberId int,
    @DeviceKey uniqueidentifier,
    @UserAgent nvarchar(512),
    @IpAddress varchar(45)
as
begin
    set nocount on
    set xact_abort on

    declare @RehearsalId int
    declare @Cancelled bit
    declare @DeviceId int

    select @RehearsalId = Id, @Cancelled = Cancelled from choir.Rehearsals where [Day] = @Date
    if @RehearsalId is null
    begin
        select Result = 0
        return
    end

    if @Cancelled = 1
    begin
        select Result = 4
        return
    end

    if not exists (select 1 from choir.Members where Id = @MemberId)
    begin
        select Result = 3
        return
    end

    begin tran

    if exists (select 1 from choir.Attendance with (updlock, holdlock) where RehearsalId = @RehearsalId and MemberId = @MemberId)
    begin
        commit
        select Result = 2
        return
    end

    select @DeviceId = Id from choir.Devices with (updlock, holdlock) where DeviceKey = @DeviceKey
    if @DeviceId is null
    begin
        insert choir.Devices (DeviceKey, UserAgent) values (@DeviceKey, @UserAgent)
        set @DeviceId = scope_identity()
    end

    insert choir.Attendance (RehearsalId, MemberId, DeviceId, IpAddress)
    values (@RehearsalId, @MemberId, @DeviceId, @IpAddress)

    commit
    select Result = 1
end
GO

if object_id('choir.sp_GetRehearsals') is not null
    drop procedure choir.sp_GetRehearsals
GO

create procedure choir.sp_GetRehearsals
    @From date
as
begin
    set nocount on

    select [Date], Cancelled, Comment from choir.Rehearsals where [Day] >= @From order by [Date]
end
GO

if object_id('choir.sp_GetSummary') is not null
    drop procedure choir.sp_GetSummary
GO

create procedure choir.sp_GetSummary
    @To date
as
begin
    set nocount on

    -- A cancelled rehearsal is not a rehearsal that anybody missed: it stays out of the summary.
    select Id, [Date] from choir.Rehearsals where [Day] <= @To and Cancelled = 0 order by [Date]

    select Id, FirstName, LastName, Voice from choir.Members order by Voice, LastName, FirstName

    select a.RehearsalId, a.MemberId
    from choir.Attendance as a
        join choir.Rehearsals as r on r.Id = a.RehearsalId
    where r.[Day] <= @To and r.Cancelled = 0
end
GO
