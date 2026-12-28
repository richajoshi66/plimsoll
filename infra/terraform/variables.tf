variable "name" {
  description = "Start of the project names, and of the address: <name>-api.vercel.app must be free."
  type        = string
  default     = "plimsoll"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,40}$", var.name))
    error_message = "Use 3 to 41 lower-case letters, digits and hyphens, starting with a letter."
  }
}

variable "neon_org_id" {
  description = "The Neon organisation that owns the databases."
  type        = string
}

variable "vercel_team" {
  description = "Slug or id of the Vercel team. Null for the token's default."
  type        = string
  default     = null
}

# The database and the functions belong next to each other: a page makes several queries.
variable "neon_region" {
  description = "Where the databases are."
  type        = string
  default     = "aws-eu-central-1"
}

variable "vercel_region" {
  description = "Where the functions run. Keep it beside neon_region."
  type        = string
  default     = "fra1"
}

# Ephemeral: Terraform passes these on and writes them to neither the plan nor the state.
variable "app_password" {
  description = "Password of the role plimsoll_app, the same one that database.ts setup is given."
  type        = string
  sensitive   = true
  ephemeral   = true

  validation {
    condition     = length(var.app_password) >= 24
    error_message = "Use at least 24 random characters."
  }
}

variable "webhook_key" {
  description = "32 random bytes in base64. Changing it changes the signing secret of every webhook."
  type        = string
  sensitive   = true
  ephemeral   = true

  validation {
    condition     = can(regex("^[A-Za-z0-9+/]{43}=$", var.webhook_key))
    error_message = "Use 32 bytes in base64, for example from: openssl rand -base64 32"
  }
}

variable "secrets_version" {
  description = "Raise this by one to send changed secrets. Terraform cannot see that they changed."
  type        = number
  default     = 1
}
