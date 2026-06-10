from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql://postgres@localhost:5433/nycrealestate"
    socrata_app_token: str = ""
    arms_length_min_price: int = 10_000

    # hard cap on GeoJSON features returned by the map endpoint
    max_map_features: int = 50_000
    default_map_features: int = 25_000


settings = Settings()
