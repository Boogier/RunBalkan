-- Migration 003: choir.sp_AddMember takes the optional @Email and @Phone.
-- Needs migration 002 (columns Email and Phone). Run it before deploying the new choir-api.ashx; the old handler still works with the new procedure.
-- Safe to run again: the procedure is dropped and created anew. It never returns Email or Phone: the API does not expose them.

if col_length('choir.Members', 'Email') is null or col_length('choir.Members', 'Phone') is null
    raiserror('choir.Members has no Email/Phone columns: run migrations/002_members_email_phone.sql first.', 16, 1)
GO

if object_id('choir.sp_AddMember') is not null
    drop procedure choir.sp_AddMember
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
