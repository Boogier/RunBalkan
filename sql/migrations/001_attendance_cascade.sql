-- Migration 001: foreign keys of choir.Attendance get ON DELETE CASCADE.
-- Needed only for a database created by sql/init.sql before this change; init.sql already creates the keys this way.
-- Safe to run again: a key that already cascades is left alone.

if object_id('choir.Attendance') is null
    raiserror('choir.Attendance does not exist: run sql/init.sql first.', 16, 1)
GO

if exists (select 1 from sys.foreign_keys where name = 'FK_choir_Attendance_Rehearsals' and parent_object_id = object_id('choir.Attendance') and delete_referential_action = 0)
    alter table choir.Attendance drop constraint FK_choir_Attendance_Rehearsals
if not exists (select 1 from sys.foreign_keys where name = 'FK_choir_Attendance_Rehearsals' and parent_object_id = object_id('choir.Attendance'))
    alter table choir.Attendance add constraint FK_choir_Attendance_Rehearsals
        foreign key (RehearsalId) references choir.Rehearsals (Id) on delete cascade

if exists (select 1 from sys.foreign_keys where name = 'FK_choir_Attendance_Members' and parent_object_id = object_id('choir.Attendance') and delete_referential_action = 0)
    alter table choir.Attendance drop constraint FK_choir_Attendance_Members
if not exists (select 1 from sys.foreign_keys where name = 'FK_choir_Attendance_Members' and parent_object_id = object_id('choir.Attendance'))
    alter table choir.Attendance add constraint FK_choir_Attendance_Members
        foreign key (MemberId) references choir.Members (Id) on delete cascade

if exists (select 1 from sys.foreign_keys where name = 'FK_choir_Attendance_Devices' and parent_object_id = object_id('choir.Attendance') and delete_referential_action = 0)
    alter table choir.Attendance drop constraint FK_choir_Attendance_Devices
if not exists (select 1 from sys.foreign_keys where name = 'FK_choir_Attendance_Devices' and parent_object_id = object_id('choir.Attendance'))
    alter table choir.Attendance add constraint FK_choir_Attendance_Devices
        foreign key (DeviceId) references choir.Devices (Id) on delete cascade
GO
