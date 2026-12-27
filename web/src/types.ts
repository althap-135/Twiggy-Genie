export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  injection_detected: boolean;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  estimated_eta_minutes: number;
  min_safe_dish_price: number | null;
  safe_dish_count: number;
}

export interface DishSummary {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  safe_for_user: boolean;
  diet_ok: boolean;
  blocked_allergens: string[];
}

export interface CartItemSummary {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_is_open: boolean;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  eta_minutes: number;
  distance_km: number;
}

export interface CartSummary {
  user_id: string;
  items: CartItemSummary[];
  item_count: number;
  restaurant_ids: string[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  budget: number;
  budget_exceeded: boolean;
  requires_high_value_confirm: boolean;
  delivery_address: string;
}

export interface OrderPreviewSummary extends CartSummary {
  confirmation_id: string;
  expires_at: string;
  warning?: string;
}

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface OrderSummary {
  id: string;
  status: OrderStatus;
  delivery_address: string;
  items: CartItemSummary[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  status_history: Array<{ status: OrderStatus; timestamp: string; message: string }>;
  created_at: string;
  updated_at: string;
}

export interface ToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  durationMs: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolTraces: ToolTrace[];
  createdAt: string;
  streaming?: boolean;
}

export interface GenieContext {
  llmConfigured: boolean;
  model: string;
  timeContext: { period: string; suggestion: string; hour: number };
  preferences: {
    total_orders: number;
    favorite_restaurants: Array<{ restaurant_id: string; name: string; count: number }>;
    usual_dishes: Array<{ dish_id: string; name: string; restaurant_id: string; count: number }>;
  };
}
