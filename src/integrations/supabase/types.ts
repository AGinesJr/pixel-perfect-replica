export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      badges: {
        Row: {
          created_at: string
          criteria: string | null
          description: string | null
          evidence_url: string | null
          expires_at: string | null
          id: string
          image_url: string | null
          issued_at: string
          issuer: string
          metadata: NonNullable<Json>
          share_token: string | null
          slug: string
          title: string
          updated_at: string
          user_id: string
          visibility: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          criteria?: string | null
          description?: string | null
          evidence_url?: string | null
          expires_at?: string | null
          id?: string
          image_url?: string | null
          issued_at?: string
          issuer?: string
          metadata?: NonNullable<Json>
          share_token?: string | null
          slug: string
          title: string
          updated_at?: string
          user_id?: string
          visibility?: string
        }
        Update: {
          created_at?: string
          criteria?: string | null
          description?: string | null
          evidence_url?: string | null
          expires_at?: string | null
          id?: string
          image_url?: string | null
          issued_at?: string
          issuer?: string
          metadata?: NonNullable<Json>
          share_token?: string | null
          slug?: string
          title?: string
          updated_at?: string
          user_id?: string
          visibility?: string
        }
        Relationships: []
      }
      digest_queue: {
        Row: {
          created_at: string
          id: string
          payload: NonNullable<Json>
          sent_at: string | null
          user_id: string
          week_start: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          payload?: NonNullable<Json>
          sent_at?: string | null
          user_id: string
          week_start: string
        }
        Update: {
          created_at?: string
          id?: string
          payload?: NonNullable<Json>
          sent_at?: string | null
          user_id?: string
          week_start?: string
        }
        Relationships: []
      }
      extension_tokens: {
        Row: {
          created_at: string
          id: string
          last_used_at: string | null
          name: string
          revoked_at: string | null
          token_hash: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          last_used_at?: string | null
          name?: string
          revoked_at?: string | null
          token_hash: string
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          last_used_at?: string | null
          name?: string
          revoked_at?: string | null
          token_hash?: string
          user_id?: string
        }
        Relationships: []
      }
      practice_data: {
        Row: {
          applications: NonNullable<Json>
          created_at: string
          reflection: string | null
          saved_jobs: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          applications?: NonNullable<Json>
          created_at?: string
          reflection?: string | null
          saved_jobs?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          applications?: NonNullable<Json>
          created_at?: string
          reflection?: string | null
          saved_jobs?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      practice_jobs: {
        Row: {
          country_code: string
          created_at: string
          difficulty: number
          employer: string
          employment_type: string
          experience_level: string
          id: string
          industry: string
          is_active: boolean
          location: string
          posted_label: string
          preferred_qualifications: string[]
          required_qualifications: string[]
          responsibilities: string[]
          salary_max: number
          salary_min: number
          search_text: string
          source_type: string
          summary: string
          title: string
          updated_at: string
          workplace_type: string
        }
        ComputedFields: never
        Insert: {
          country_code?: string
          created_at?: string
          difficulty: number
          employer: string
          employment_type: string
          experience_level: string
          id: string
          industry: string
          is_active?: boolean
          location: string
          posted_label?: string
          preferred_qualifications?: string[]
          required_qualifications?: string[]
          responsibilities?: string[]
          salary_max: number
          salary_min: number
          search_text?: string
          source_type?: string
          summary: string
          title: string
          updated_at?: string
          workplace_type: string
        }
        Update: {
          country_code?: string
          created_at?: string
          difficulty?: number
          employer?: string
          employment_type?: string
          experience_level?: string
          id?: string
          industry?: string
          is_active?: boolean
          location?: string
          posted_label?: string
          preferred_qualifications?: string[]
          required_qualifications?: string[]
          responsibilities?: string[]
          salary_max?: number
          salary_min?: number
          search_text?: string
          source_type?: string
          summary?: string
          title?: string
          updated_at?: string
          workplace_type?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_data_url: string
          avatar_url: string | null
          bio: string | null
          city: string
          contact_email: string
          created_at: string
          display_name: string
          headline: string | null
          links: NonNullable<Json>
          phone: string
          resume_text: string
          state: string
          updated_at: string
          user_id: string
          zip_code: string
        }
        ComputedFields: never
        Insert: {
          avatar_data_url?: string
          avatar_url?: string | null
          bio?: string | null
          city?: string
          contact_email?: string
          created_at?: string
          display_name?: string
          headline?: string | null
          links?: NonNullable<Json>
          phone?: string
          resume_text?: string
          state?: string
          updated_at?: string
          user_id: string
          zip_code?: string
        }
        Update: {
          avatar_data_url?: string
          avatar_url?: string | null
          bio?: string | null
          city?: string
          contact_email?: string
          created_at?: string
          display_name?: string
          headline?: string | null
          links?: NonNullable<Json>
          phone?: string
          resume_text?: string
          state?: string
          updated_at?: string
          user_id?: string
          zip_code?: string
        }
        Relationships: []
      }
      share_links: {
        Row: {
          created_at: string
          expires_at: string | null
          id: string
          label: string | null
          last_viewed_at: string | null
          owner_id: string
          resource_id: string | null
          resource_type: string
          revoked_at: string | null
          token_hash: string
          updated_at: string
          view_count: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at?: string | null
          id?: string
          label?: string | null
          last_viewed_at?: string | null
          owner_id: string
          resource_id?: string | null
          resource_type?: string
          revoked_at?: string | null
          token_hash: string
          updated_at?: string
          view_count?: number
        }
        Update: {
          created_at?: string
          expires_at?: string | null
          id?: string
          label?: string | null
          last_viewed_at?: string | null
          owner_id?: string
          resource_id?: string | null
          resource_type?: string
          revoked_at?: string | null
          token_hash?: string
          updated_at?: string
          view_count?: number
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean
          created_at: string
          current_period_end: string | null
          id: string
          plan: string
          status: string
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          id?: string
          plan?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          id?: string
          plan?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      tracker_entries: {
        Row: {
          created_at: string
          deadline: string | null
          external_id: string | null
          id: string
          kind: string
          metadata: NonNullable<Json>
          notes: string | null
          organization: string | null
          source: string
          source_url: string | null
          status: string
          title: string
          updated_at: string
          url: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deadline?: string | null
          external_id?: string | null
          id?: string
          kind: string
          metadata?: NonNullable<Json>
          notes?: string | null
          organization?: string | null
          source?: string
          source_url?: string | null
          status?: string
          title: string
          updated_at?: string
          url?: string | null
          user_id?: string
        }
        Update: {
          created_at?: string
          deadline?: string | null
          external_id?: string | null
          id?: string
          kind?: string
          metadata?: NonNullable<Json>
          notes?: string | null
          organization?: string | null
          source?: string
          source_url?: string | null
          status?: string
          title?: string
          updated_at?: string
          url?: string | null
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      leaderboard_weekly: {
        Row: {
          display_name: string | null
          sessions_this_week: number | null
          total_score: number | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      has_active_subscription: {
        Args: { p_user_id?: string }
        Returns: boolean
      }
      resolve_share_link: {
        Args: { p_token: string }
        Returns: {
          avatar_url: string
          bio: string
          display_name: string
          headline: string
          links: Json
          owner_id: string
          resource_id: string
          resource_type: string
        }[]
      }
      user_streak: { Args: { p_user_id?: string }; Returns: number }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
