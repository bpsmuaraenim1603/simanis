import styles from "@/src/utils/style";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AiOutlineEye, AiOutlineEyeInvisible } from "react-icons/ai";
import { useState } from "react";
import toast from "react-hot-toast";
import { useMutation } from "@apollo/client";
import { LOGIN_USER } from "@/src/graphql/actions/login.action";
import Cookies from "js-cookie";
import { rememberSession } from "@/src/utils/fieldSession";
import { landingPath } from "@/src/utils/roles";

const formSchema = z.object({
  email: z.string().email({ message: "Email tidak valid" }),
  password: z.string().min(8, { message: "Password minimal 8 karakter" }),
});

type LoginSchema = z.infer<typeof formSchema>;

const Login = ({ setActiveState }: { setActiveState: (e: string) => void }) => {
  const [Login, { loading }] = useMutation(LOGIN_USER);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
  } = useForm<LoginSchema>({
    resolver: zodResolver(formSchema),
  });

  const isProd = process.env.NODE_ENV === "production";
  const cookieOpts = {
    expires: 30,
    sameSite: "lax" as const,
    path: "/",
    secure: isProd,
  };

  const [show, setShow] = useState(false);

  const onSubmit = async (data: LoginSchema) => {
    const loginData = {
      email: data.email,
      password: data.password,
    };
    try {
      const response = await Login({
        variables: loginData,
      });

      const login = response.data?.Login;

      if (!login?.user) {
        toast.error("Login gagal");
        return;
      }

      Cookies.set("refresh_token", login.refreshToken, cookieOpts);
      Cookies.set("access_token", login.accessToken, cookieOpts);

      await rememberSession(login.user.id).catch(() => {});
      toast.success("Login berhasil!");

      window.location.replace(landingPath(login.user));
    } catch (err: any) {
      const message =
        err?.graphQLErrors?.[0]?.message ||
        err?.networkError?.message ||
        "Email atau password salah";

      toast.error(message);
    }
  };

  return (
    <div className="py-2 px-4 space-y-5">
      <h1 className={`${styles.title}`}>Masuk ke SIMANIS</h1>
      <form onSubmit={handleSubmit(onSubmit)}>
        <label htmlFor="email" className="text-[16px] font-Poppins">
          Email
        </label>
        <input
          {...register("email")}
          id="email"
          autoComplete="username"
          type="email"
          placeholder="nama@contoh.id"
          className={`${styles.input} shadow-sm`}
        />
        {errors.email && (
          <span className="text-red-700 block mt-1">
            {`${errors.email.message}`}
          </span>
        )}
        <div className="w-full mt-5 relative mb-1">
          <label htmlFor="password" className="text-[16px] font-Poppins">
            Kata sandi
          </label>
          <input
            {...register("password")}
            id="password"
            autoComplete="current-password"
            type={!show ? "password" : "text"}
            placeholder="Masukkan kata sandi"
            className={`${styles.input} shadow-sm`}
          />
          {errors.password && (
            <span className="text-red-700 block mt-1">
              {`${errors.password.message}`}
            </span>
          )}
          <button
            type="button"
            className="absolute right-0 top-9 p-3"
            aria-label={
              show ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"
            }
            onClick={() => setShow(!show)}
          >
            {show ? (
              <AiOutlineEye size={20} />
            ) : (
              <AiOutlineEyeInvisible size={20} />
            )}
          </button>
        </div>
        <div className="w-full mt-5">
          <button
            type="button"
            onClick={() => setActiveState("ForgotPassword")}
            className={
              "text-[16px] font-Poppins text-xs text-blue-700 block w-full text-right cursor-pointer"
            }
          >
            Lupa kata sandi?
          </button>
          <input
            type="submit"
            value={loading ? "Memeriksa…" : "Masuk"}
            disabled={isSubmitting || loading}
            className={`${styles.button} my-2 text-white`}
          />
        </div>
        {/* <h5 className="text-center pt-6 font-Poppins text-[14px]">
          Or join with
        </h5> */}
        {/* <div
          className="flex items-center justify-center my-2"
          onClick={() => signIn()}
        > */}
        {/* <FcGoogle size={30} className="cursor-pointer mr-2" /> */}
        {/* <AiFillGithub size={30} className="cursor-pointer ml-2" /> */}
        {/* </div> */}
        <h5 className="text-center pt-2 font-Poppins text-[14px] ">
          Belum punya akun?
          <span
            className="text-blue-700 pl-1 cursor-pointer"
            onClick={() => setActiveState("Signup")}
          >
            Daftar
          </span>
        </h5>
        <br />
      </form>
    </div>
  );
};

export default Login;
