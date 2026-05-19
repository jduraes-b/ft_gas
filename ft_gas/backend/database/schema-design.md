# Database Schema Design

## 🗄️ Database Structure Overview
This document outlines the MariaDB database design for the gas station price comparison system.

## Tables Design

### 1. gas_stations
**Purpose**: Store information about each gas station
```sql
CREATE TABLE gas_stations (
    id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(100) NOT NULL,
    brand VARCHAR(50) NOT NULL,        -- e.g., "Galp", "Repsol", "BP"
    address VARCHAR(255) NOT NULL,
    city VARCHAR(50) NOT NULL,
    district VARCHAR(50) NOT NULL,     -- Portuguese districts
    postal_code VARCHAR(10),
    latitude DECIMAL(10, 8),           -- For map positioning
    longitude DECIMAL(11, 8),          -- For map positioning
    phone VARCHAR(20),
    services JSON,                     -- Store array of services (shop, car wash, etc.)
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
```

### 2. fuel_types
**Purpose**: Define available fuel types
```sql
CREATE TABLE fuel_types (
    id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(50) NOT NULL UNIQUE,  -- e.g., "Gasoline 95", "Diesel", "GPL"
    code VARCHAR(10) NOT NULL UNIQUE   -- e.g., "G95", "DSL", "GPL"
);
```

### 3. fuel_prices
**Purpose**: Store current and historical fuel prices
```sql
CREATE TABLE fuel_prices (
    id INT PRIMARY KEY AUTO_INCREMENT,
    station_id INT NOT NULL,
    fuel_type_id INT NOT NULL,
    price DECIMAL(5,3) NOT NULL,       -- Price in euros (e.g., 1.589)
    date_recorded DATE NOT NULL,
    time_recorded TIME NOT NULL,
    source VARCHAR(50),                -- How price was obtained (API, manual, etc.)
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    FOREIGN KEY (station_id) REFERENCES gas_stations(id) ON DELETE CASCADE,
    FOREIGN KEY (fuel_type_id) REFERENCES fuel_types(id),
    
    -- Ensure one price per station per fuel type per day
    UNIQUE KEY unique_daily_price (station_id, fuel_type_id, date_recorded)
);
```

### 4. districts
**Purpose**: Store Portuguese administrative divisions
```sql
CREATE TABLE districts (
    id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(50) NOT NULL UNIQUE,
    region VARCHAR(50) NOT NULL        -- Norte, Centro, Lisboa, Alentejo, Algarve
);
```

## 📊 Relationships
- `gas_stations` → `fuel_prices` (One-to-Many)
- `fuel_types` → `fuel_prices` (One-to-Many)
- `districts` → `gas_stations` (One-to-Many)

## 🔍 Key Indexes for Performance
```sql
-- For location-based searches
CREATE INDEX idx_location ON gas_stations(latitude, longitude);

-- For price queries by date
CREATE INDEX idx_price_date ON fuel_prices(date_recorded, fuel_type_id);

-- For station brand filtering
CREATE INDEX idx_brand ON gas_stations(brand);

-- For city-based searches
CREATE INDEX idx_city ON gas_stations(city, district);
```

## 🎯 Common Queries to Optimize For
1. Find cheapest gas stations within X km of coordinates
2. Get price history for specific fuel type
3. Compare prices across different brands
4. Find all stations in a specific city/district
5. Get latest prices for all fuel types at a station

## 📝 Sample Data Structure
```json
// Example gas station with related data
{
  "station": {
    "id": 1,
    "name": "Galp Energia - Avenidas",
    "brand": "Galp",
    "city": "Lisboa",
    "district": "Lisboa"
  },
  "prices": [
    {
      "fuel_type": "Gasoline 95",
      "price": 1.589,
      "date": "2025-11-13"
    },
    {
      "fuel_type": "Diesel",
      "price": 1.449,
      "date": "2025-11-13"
    }
  ]
}
```

## 🚀 Future Enhancements
- User favorites table
- Price alerts table
- User reviews/ratings table
- Station amenities normalization
