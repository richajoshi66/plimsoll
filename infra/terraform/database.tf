# Two projects, so that previews share nothing with production: no data, no passwords, and not the
# free compute hours either, which Neon counts per project.
#
# There is deliberately no neon_role here. Neon lets every role made through its API skip row-level
# security, and that is what keeps tenants apart. The roles are made with SQL, by
# apps/api/scripts/database.ts setup. The API also refuses to serve as a role that could skip it.
locals {
  databases = {
    production = var.name
    preview    = "${var.name}-preview"
  }
}

resource "neon_project" "this" {
  for_each = local.databases

  name       = each.value
  org_id     = var.neon_org_id
  region_id  = var.neon_region
  pg_version = 18

  # Without a time limit of our own: on the free plan a compute sleeps after 5 idle minutes.
  primary_compute = {
    autoscaling_limit_min_cu = 0.25
    autoscaling_limit_max_cu = 1
  }

  lifecycle {
    # A ledger that must never change should not vanish with a renamed variable.
    prevent_destroy = true
  }
}
