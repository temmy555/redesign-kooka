-- "Hari ini" (operational dashboard) gets its own permission so it can be
-- granted independently of Laporan (report.view) from Pengaturan → Role &
-- akses. Existing access is preserved: OWNER, FRONT_OFFICE, and every role
-- that currently holds report.view receive dashboard.view.

INSERT INTO permissions (code, module, description, sensitive)
VALUES ('dashboard.view', 'reporting', 'View the Hari ini operational dashboard', false)
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE p.code = 'dashboard.view'
  AND r.status = 'ACTIVE'
  AND (
    r.code IN ('OWNER', 'FRONT_OFFICE')
    OR EXISTS (
      SELECT 1
      FROM role_permissions rp
      JOIN permissions rv ON rv.id = rp.permission_id
      WHERE rp.role_id = r.id AND rv.code = 'report.view'
    )
  )
ON CONFLICT (role_id, permission_id) DO NOTHING;
