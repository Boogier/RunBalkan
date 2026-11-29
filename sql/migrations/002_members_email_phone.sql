-- Migration 002: choir.Members gets the optional columns Email and Phone.
-- Needed only for a database created by sql/init.sql before this change; init.sql already creates them.
-- Safe to run again: a column that exists is left alone.

if object_id('choir.Members') is null
    raiserror('choir.Members does not exist: run sql/init.sql first.', 16, 1)
GO

if col_length('choir.Members', 'Email') is null
    alter table choir.Members add Email nvarchar(254) null

if col_length('choir.Members', 'Phone') is null
    alter table choir.Members add Phone nvarchar(32) null
GO
