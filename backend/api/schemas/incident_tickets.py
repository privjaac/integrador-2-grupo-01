from typing import Literal

from pydantic import ConfigDict, Field, field_validator

from api.schemas.safe_input import SafeInputModel


PriorityCode = Literal['P1', 'P2', 'P3', 'P4']
StatusCode = Literal['open', 'diagnosing', 'resolved', 'closed']


class IncidentTicketCreate(SafeInputModel):
    model_config = ConfigDict(extra='forbid')

    title: str = Field(min_length=1, max_length=150)
    module: str = Field(min_length=1, max_length=80)
    description: str = Field(min_length=1, max_length=4000)
    priority: PriorityCode

    @field_validator('title', 'module', 'description', mode='before')
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class IncidentTicketAssignment(SafeInputModel):
    model_config = ConfigDict(extra='forbid')

    assignee_id: int = Field(gt=0)


class IncidentTicketTransition(SafeInputModel):
    model_config = ConfigDict(extra='forbid')

    status: StatusCode
