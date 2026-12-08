# Storage

A Constructive Desktop plugin for the buckets and files of one database: create
a bucket (the platform provisions it), upload a file and see whether the
platform confirmed (`uploaded`) or refused (`rejected`, with its reason) it,
and copy a file's `file_id`, `bucket_id` and `key` — the values a flow node such
as `document:extract_file_text` is given.

The database is the open Desktop project's, or a database ID you enter.

It needs a Desktop whose plugin host offers the `storage` GraphQL service and
`host.upload`: the file's bytes are sent by Desktop's main process to the URL
the backend issued for this upload, so browser CORS does not apply.

Not here yet: downloads, deletes, versions, entity-scoped storage (data rooms,
orgs). A flow cannot yet read a stored file by reference without writing back
to its table (constructive-planning#2628).
