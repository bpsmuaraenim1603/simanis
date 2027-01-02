import { gql } from "@apollo/client";

export type IkiOption = {
  id: string;
  name: string;
  year: number;
  code: string;
  ikuName: string;
};
export type Activity = {
  id: string;
  name: string;
  endDate: string;
  target: number;
  collected: number;
  complete: boolean;
};
export type EmployeeIki = {
  outcome?: string;
  target?: number;
  id: string;
  name: string;
  employeeId: string;
  employee: string;
  activities: Activity[];
};
export type Iki = {
  outcome?: string;
  target?: number;
  employees: EmployeeIki[];
  id: string;
  name: string;
  teamId: string;
  team: string;
  chief: string;
  editable: boolean;
  activities: Activity[];
};
export type Iku = {
  unit?: string;
  pkTarget?: number | null;
  id: string;
  code: string;
  name: string;
  objective: string;
  outcome: string;
  target: number;
  editable: boolean;
  total: number;
  completed: number;
  percent: number | null;
  items: Iki[];
};
export type Board = {
  annualIndicators: {
    supervisors: { id: string; name: string }[];
    indicators: Iku[];
    teams: { id: string; name: string; chief: string }[];
    unlinked: number;
  };
};
export const TEAM_IKI = gql`
  query SurveyTeamIndicatorOptions($teamId: ID!) {
    teamIndicatorOptions(teamId: $teamId) {
      id
      name
      year
      code
      ikuName
    }
  }
`;
export const ANNUAL_INDICATORS = gql`
  query SurveyAnnualIndicators($year: Int!) {
    annualIndicators(year: $year) {
      supervisors {
        id
        name
      }
      teams {
        id
        name
        chief
      }
      unlinked
      indicators {
        id
        code
        name
        objective
        unit
        pkTarget
        outcome
        target
        total
        completed
        percent
        editable
        items {
          id
          name
          teamId
          target
          outcome
          team
          chief
          editable
          employees {
            id
            name
            employeeId
            target
            outcome
            employee
            activities {
              id
              name
              target
              collected
              complete
              endDate
            }
          }
          activities {
            id
            name
            target
            collected
            complete
            endDate
          }
        }
      }
    }
  }
`;
export const SAVE_IKU = gql`
  mutation SurveySaveIku($input: IkuInput!) {
    saveIku(input: $input)
  }
`;
export const SAVE_IKI = gql`
  mutation SurveySaveIki($input: IkiInput!) {
    saveIki(input: $input)
  }
`;
export const DELETE_IKU = gql`
  mutation SurveyDeleteIku($id: ID!) {
    deleteIku(id: $id)
  }
`;
export const DELETE_IKI = gql`
  mutation SurveyDeleteIki($id: ID!) {
    deleteIki(id: $id)
  }
`;

export const SAVE_EMPLOYEE = gql`
  mutation SurveySaveEmployeeIki($input: EmployeeIkiInput!) {
    saveEmployeeIki(input: $input)
  }
`;
export const DELETE_EMPLOYEE = gql`
  mutation SurveyDeleteEmployeeIki($id: ID!) {
    deleteEmployeeIki(id: $id)
  }
`;

export const IMPORT_INDICATORS = gql`
  mutation SurveyImportIndicators(
    $year: Int!
    $kind: String!
    $rows: [IndicatorImportRow!]!
  ) {
    importIndicators(year: $year, kind: $kind, rows: $rows)
  }
`;
