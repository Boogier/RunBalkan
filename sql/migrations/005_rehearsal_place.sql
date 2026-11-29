-- Migration 005: choir.Rehearsals gets the optional Place (where the rehearsal is held).
-- Needs migration 004 (Cancelled, [Day]). Run it before deploying the new choir-api.ashx; the old handler ignores the new column.
-- Set it by hand, for example: update choir.Rehearsals set Place = N'Studio 5' where Id = ...
-- Safe to run again: the column is added once, the procedures are dropped and created anew.

if col_length('choir.Rehearsals', 'Cancelled') is null or col_length('choir.Rehearsals', 'Day') is null
    raiserror('choir.Rehearsals has no Cancelled/Day columns: run migrations/004_rehearsal_time_cancelled.sql first.', 16, 1)
GO

if col_length('choir.Rehearsals', 'Place') is null
    alter table choir.Rehearsals add Place nvarchar(200) null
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
        RehearsalPlace = r.Place,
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

if object_id('choir.sp_GetRehearsals') is not null
    drop procedure choir.sp_GetRehearsals
GO

create procedure choir.sp_GetRehearsals
    @From date
as
begin
    set nocount on

    select [Date], Cancelled, Place, Comment from choir.Rehearsals where [Day] >= @From order by [Date]
end
GO
