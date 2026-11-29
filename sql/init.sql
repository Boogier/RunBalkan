-- Choir attendance (run-balkan.com choir pages): schema choir, tables and procedures used by public/choir-api.ashx.
-- Run with sqlcmd or SSMS (GO separates batches). Needs SQL Server 2008 or newer and the right to create a schema. Safe to run again: it does nothing when schema choir exists.

-- A database that already has schema choir keeps it untouched: the rest of the script is compiled but not run.
if schema_id('choir') is not null
begin
    if object_id('choir.Rehearsals') is null or object_id('choir.Members') is null
        or object_id('choir.Devices') is null or object_id('choir.Attendance') is null
        or object_id('choir.sp_GetDay') is null or object_id('choir.sp_FindMembers') is null
        or object_id('choir.sp_AddMember') is null or object_id('choir.sp_MarkAttendance') is null
        or object_id('choir.sp_GetRehearsals') is null or object_id('choir.sp_GetSummary') is null
        print 'Schema choir exists but is incomplete: nothing was changed. Drop what exists of it, then run this script again.'
    else
        print 'Schema choir already exists: nothing was changed.'
    set noexec on
end
GO

create schema choir
GO

create table choir.Rehearsals (
    Id int identity(1, 1) not null constraint PK_choir_Rehearsals primary key,
    [Date] date not null,
    Comment nvarchar(500) null
)
create unique index UX_choir_Rehearsals_Date on choir.Rehearsals ([Date])

create table choir.Members (
    Id int identity(1, 1) not null constraint PK_choir_Members primary key,
    -- Names are unique case-insensitively, whatever the database's default collation is.
    FirstName nvarchar(50) collate Latin1_General_100_CI_AS not null,
    LastName nvarchar(50) collate Latin1_General_100_CI_AS not null,
    Voice tinyint not null constraint CK_choir_Members_Voice check (Voice between 1 and 4),
    Email nvarchar(254) null,
    Phone nvarchar(32) null,
    CreatedAt datetime2(0) not null constraint DF_choir_Members_CreatedAt default sysutcdatetime()
)
create unique index UX_choir_Members_Name on choir.Members (LastName, FirstName)

create table choir.Devices (
    Id int identity(1, 1) not null constraint PK_choir_Devices primary key,
    DeviceKey uniqueidentifier not null,
    UserAgent nvarchar(512) null,
    CreatedAt datetime2(0) not null constraint DF_choir_Devices_CreatedAt default sysutcdatetime()
)
create unique index UX_choir_Devices_DeviceKey on choir.Devices (DeviceKey)

create table choir.Attendance (
    Id int identity(1, 1) not null constraint PK_choir_Attendance primary key,
    RehearsalId int not null constraint FK_choir_Attendance_Rehearsals references choir.Rehearsals (Id) on delete cascade,
    MemberId int not null constraint FK_choir_Attendance_Members references choir.Members (Id) on delete cascade,
    DeviceId int not null constraint FK_choir_Attendance_Devices references choir.Devices (Id) on delete cascade,
    IpAddress varchar(45) null,
    CreatedAt datetime2(0) not null constraint DF_choir_Attendance_CreatedAt default sysutcdatetime()
)
create unique index UX_choir_Attendance_Rehearsal_Member on choir.Attendance (RehearsalId, MemberId)
GO

create procedure choir.sp_GetDay
    @Date date,
    @MemberId int = null
as
begin
    set nocount on

    select
        RehearsalId = r.Id,
        RehearsalComment = r.Comment,
        MemberId = m.Id,
        m.FirstName,
        m.LastName,
        m.Voice,
        Attended = cast(case when a.Id is null then 0 else 1 end as bit)
    from (select 1 as One) as d
        left join choir.Rehearsals as r on r.[Date] = @Date
        left join choir.Members as m on m.Id = @MemberId
        left join choir.Attendance as a on a.RehearsalId = r.Id and a.MemberId = m.Id
end
GO

create procedure choir.sp_FindMembers
    @FirstName nvarchar(50),
    @LastName nvarchar(50)
as
begin
    set nocount on

    -- The caller guarantees that the inputs hold no LIKE wildcards.
    -- Accent-insensitive: typing sce or dord (no diacritics) finds names written with the Serbian letters.
    select top (10) Id, FirstName, LastName, Voice
    from choir.Members
    where (@FirstName = N'' or FirstName collate Latin1_General_100_CI_AI like N'%' + @FirstName + N'%')
        and (@LastName = N'' or LastName collate Latin1_General_100_CI_AI like N'%' + @LastName + N'%')
    order by LastName, FirstName
end
GO

create procedure choir.sp_AddMember
    @FirstName nvarchar(50),
    @LastName nvarchar(50),
    @Voice tinyint,
    @Email nvarchar(254) = null,
    @Phone nvarchar(32) = null
as
begin
    set nocount on
    set xact_abort on

    declare @Id int

    begin tran

    select @Id = Id
    from choir.Members with (updlock, holdlock)
    where FirstName = @FirstName and LastName = @LastName

    if @Id is null
    begin
        insert choir.Members (FirstName, LastName, Voice, Email, Phone) values (@FirstName, @LastName, @Voice, @Email, @Phone)
        set @Id = scope_identity()
    end
    else
    begin
        -- The endpoint is open: contacts of an existing member are only filled in when empty, never overwritten.
        update choir.Members
        set Email = coalesce(Email, @Email), Phone = coalesce(Phone, @Phone)
        where Id = @Id and ((Email is null and @Email is not null) or (Phone is null and @Phone is not null))
    end

    commit

    select Id, FirstName, LastName, Voice from choir.Members where Id = @Id
end
GO

-- Result: 0 no rehearsal on @Date, 1 marked now, 2 already marked, 3 unknown member.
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
    declare @DeviceId int

    select @RehearsalId = Id from choir.Rehearsals where [Date] = @Date
    if @RehearsalId is null
    begin
        select Result = 0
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

create procedure choir.sp_GetRehearsals
    @From date
as
begin
    set nocount on

    select [Date], Comment from choir.Rehearsals where [Date] >= @From order by [Date]
end
GO

create procedure choir.sp_GetSummary
    @To date
as
begin
    set nocount on

    select Id, [Date] from choir.Rehearsals where [Date] <= @To order by [Date]

    select Id, FirstName, LastName, Voice from choir.Members order by Voice, LastName, FirstName

    select a.RehearsalId, a.MemberId
    from choir.Attendance as a
        join choir.Rehearsals as r on r.Id = a.RehearsalId
    where r.[Date] <= @To
end
GO

set noexec off
GO
