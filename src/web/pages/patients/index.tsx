import { Navigate, Route, Routes } from "react-router-dom";
import { useCan } from "../../access";
import "./patients.css";
import PatientList from "./List";
import { EditPatient, NewPatient } from "./PatientForm";
import Profile from "./Profile";
import ImportPatients from "./Import";
import { NewVisit, VisitDetail } from "./VisitForm";

/** Patients area. Owned by build session A. */
export default function PatientsArea() {
  const can = useCan();
  const back = <Navigate to="/patients" replace />;
  return (
    <Routes>
      <Route index element={<PatientList />} />
      <Route path="new" element={<NewPatient />} />
      <Route path="import" element={can("owner") ? <ImportPatients /> : back} />
      <Route path=":id" element={<Profile />} />
      <Route path=":id/edit" element={<EditPatient />} />
      <Route path=":id/visit/new" element={can("clinical") ? <NewVisit /> : back} />
      <Route path=":id/visits/:vid" element={can("clinical") ? <VisitDetail /> : back} />
    </Routes>
  );
}
